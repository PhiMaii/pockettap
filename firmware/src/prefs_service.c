#include "prefs_service.h"

#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>

#include "prefs.h"
#include "store.h"

/* Die Webseite (web/) kennt dieselben Nummern. */
#define SERVICE_UUID \
	BT_UUID_DECLARE_128(BT_UUID_128_ENCODE(0xb1f50001, 0x6d0c, 0x4c5e, 0x9a57, 0x2f3e8c71d4a0))
#define PREFS_UUID \
	BT_UUID_DECLARE_128(BT_UUID_128_ENCODE(0xb1f50002, 0x6d0c, 0x4c5e, 0x9a57, 0x2f3e8c71d4a0))

static ssize_t read_prefs(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf,
			  uint16_t len, uint16_t offset)
{
	struct prefs prefs;
	uint8_t data[PREFS_SIZE];

	store_load_prefs(&prefs);
	prefs_encode(&prefs, data);
	return bt_gatt_attr_read(conn, attr, buf, len, offset, data, sizeof(data));
}

/* Erst speichern, dann antworten: meldet die Webseite Erfolg, steht es im Flash. */
static ssize_t write_prefs(struct bt_conn *conn, const struct bt_gatt_attr *attr, const void *buf,
			   uint16_t len, uint16_t offset, uint8_t flags)
{
	struct prefs prefs;

	if (offset != 0) {
		return BT_GATT_ERR(BT_ATT_ERR_INVALID_OFFSET);
	}
	if (len != PREFS_SIZE) {
		return BT_GATT_ERR(BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
	}
	if (!prefs_decode(&prefs, buf, len)) {
		return BT_GATT_ERR(BT_ATT_ERR_VALUE_NOT_ALLOWED);
	}
	if (store_save_prefs(&prefs) != 0) {
		return BT_GATT_ERR(BT_ATT_ERR_UNLIKELY);
	}
	return len;
}

/* Unverschluesselt: der Wartungsmodus koppelt nicht. Schutz ist, dass man 5x druecken muss. */
static struct bt_gatt_attr attrs[] = {
	BT_GATT_PRIMARY_SERVICE(SERVICE_UUID),
	BT_GATT_CHARACTERISTIC(PREFS_UUID, BT_GATT_CHRC_READ | BT_GATT_CHRC_WRITE,
			       BT_GATT_PERM_READ | BT_GATT_PERM_WRITE, read_prefs, write_prefs,
			       NULL),
};

static struct bt_gatt_service service = BT_GATT_SERVICE(attrs);

int prefs_service_register(void)
{
	return bt_gatt_service_register(&service);
}
