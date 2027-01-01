#include "hid.h"

#include <zephyr/bluetooth/uuid.h>
#include <zephyr/sys/byteorder.h>

#include "conn_internal.h" /* Zephyr-intern, siehe hid_all_received() */

#define REPORT_ID        1
#define REPORT_TYPE_INPUT 1

#define FLAG_REMOTE_WAKE          BIT(0)
#define FLAG_NORMALLY_CONNECTABLE BIT(1)

struct hid_info {
	uint16_t version;
	uint8_t country;
	uint8_t flags;
} __packed;

struct report_reference {
	uint8_t id;
	uint8_t type;
} __packed;

static const struct hid_info info = {
	.version = sys_cpu_to_le16(0x0111),
	.country = 0,
	.flags = FLAG_REMOTE_WAKE | FLAG_NORMALLY_CONNECTABLE,
};

static const struct report_reference input_reference = {REPORT_ID, REPORT_TYPE_INPUT};

/*
 * iOS kann diese Beschreibung zwischenspeichern. Sie enthaelt deshalb von Anfang an alle
 * Aktionen und sollte sich nicht mehr aendern. Bit n gehoert zu Aktion n + 1.
 */
static const uint8_t report_map[] = {
	0x05, 0x0C,       /* Usage Page (Consumer) */
	0x09, 0x01,       /* Usage (Consumer Control) */
	0xA1, 0x01,       /* Collection (Application) */
	0x85, REPORT_ID,  /*   Report ID */
	0x15, 0x00,       /*   Logical Minimum (0) */
	0x25, 0x01,       /*   Logical Maximum (1) */
	0x75, 0x01,       /*   Report Size (1) */
	0x95, 0x06,       /*   Report Count (6) */
	0x09, 0xCD,       /*   Play/Pause */
	0x09, 0xB5,       /*   Scan Next Track */
	0x09, 0xB6,       /*   Scan Previous Track */
	0x09, 0xE9,       /*   Volume Increment */
	0x09, 0xEA,       /*   Volume Decrement */
	0x09, 0xE2,       /*   Mute */
	0x81, 0x02,       /*   Input (Data, Variable, Absolute) */
	0x95, 0x02,       /*   Report Count (2) */
	0x81, 0x03,       /*   Input (Constant): auf ein Byte auffuellen */
	0xC0,             /* End Collection */
};

static uint8_t input_report;

static ssize_t read_info(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf,
			 uint16_t len, uint16_t offset)
{
	return bt_gatt_attr_read(conn, attr, buf, len, offset, &info, sizeof(info));
}

static ssize_t read_report_map(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf,
			       uint16_t len, uint16_t offset)
{
	return bt_gatt_attr_read(conn, attr, buf, len, offset, report_map, sizeof(report_map));
}

static ssize_t read_input(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf,
			  uint16_t len, uint16_t offset)
{
	return bt_gatt_attr_read(conn, attr, buf, len, offset, &input_report,
				 sizeof(input_report));
}

static ssize_t read_reference(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf,
			      uint16_t len, uint16_t offset)
{
	return bt_gatt_attr_read(conn, attr, buf, len, offset, &input_reference,
				 sizeof(input_reference));
}

/* Suspend/Exit Suspend des Handys: aendert hier nichts. */
static ssize_t write_control_point(struct bt_conn *conn, const struct bt_gatt_attr *attr,
				   const void *buf, uint16_t len, uint16_t offset, uint8_t flags)
{
	if (offset != 0) {
		return BT_GATT_ERR(BT_ATT_ERR_INVALID_OFFSET);
	}
	if (len != 1) {
		return BT_GATT_ERR(BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
	}
	return len;
}

static struct bt_gatt_attr attrs[] = {
	BT_GATT_PRIMARY_SERVICE(BT_UUID_HIDS),
	BT_GATT_CHARACTERISTIC(BT_UUID_HIDS_INFO, BT_GATT_CHRC_READ, BT_GATT_PERM_READ_ENCRYPT,
			       read_info, NULL, NULL),
	BT_GATT_CHARACTERISTIC(BT_UUID_HIDS_REPORT_MAP, BT_GATT_CHRC_READ,
			       BT_GATT_PERM_READ_ENCRYPT, read_report_map, NULL, NULL),
	BT_GATT_CHARACTERISTIC(BT_UUID_HIDS_CTRL_POINT, BT_GATT_CHRC_WRITE_WITHOUT_RESP,
			       BT_GATT_PERM_WRITE_ENCRYPT, NULL, write_control_point, NULL),
	BT_GATT_CHARACTERISTIC(BT_UUID_HIDS_REPORT, BT_GATT_CHRC_READ | BT_GATT_CHRC_NOTIFY,
			       BT_GATT_PERM_READ_ENCRYPT, read_input, NULL, NULL),
	BT_GATT_CCC(NULL, BT_GATT_PERM_READ_ENCRYPT | BT_GATT_PERM_WRITE_ENCRYPT),
	BT_GATT_DESCRIPTOR(BT_UUID_HIDS_REPORT_REF, BT_GATT_PERM_READ_ENCRYPT, read_reference,
			   NULL, NULL),
};

/* Wert-Attribut des Reports: drittletztes, dahinter folgen Abo und Referenz. */
#define INPUT_ATTR (&attrs[ARRAY_SIZE(attrs) - 3])

static struct bt_gatt_service service = BT_GATT_SERVICE(attrs);

int hid_register(void)
{
	return bt_gatt_service_register(&service);
}

bool hid_is_ready(struct bt_conn *conn)
{
	return conn != NULL && bt_conn_get_security(conn) >= BT_SECURITY_L2 &&
	       bt_gatt_is_subscribed(conn, INPUT_ATTR, BT_GATT_CCC_NOTIFY);
}

static int send(struct bt_conn *conn, uint8_t report, bt_gatt_complete_func_t sent,
		void *user_data)
{
	struct bt_gatt_notify_params params = {
		.attr = INPUT_ATTR,
		.data = &input_report,
		.len = sizeof(input_report),
		.func = sent,
		.user_data = user_data,
	};

	input_report = report;
	return bt_gatt_notify_cb(conn, &params);
}

int hid_press(struct bt_conn *conn, enum action action, bt_gatt_complete_func_t sent,
	      void *user_data)
{
	return send(conn, BIT(action - ACTION_PLAY_PAUSE), sent, user_data);
}

int hid_release(struct bt_conn *conn)
{
	return send(conn, 0, NULL, NULL);
}

/*
 * Zephyr bietet dafuer keine oeffentliche Funktion, deshalb der Blick in den internen Zaehler der
 * unbestaetigten Pakete. Reihenfolge wichtig: bei einer Trennung setzt Zephyr zuerst den Zustand
 * und raeumt erst dann auf.
 */
bool hid_all_received(struct bt_conn *conn)
{
	return atomic_get(&conn->in_ll) == 0 && conn->state == BT_CONN_CONNECTED;
}
