#include "maintenance.h"

#include <hal/nrf_ficr.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/dfu/mcuboot.h>
#include <zephyr/kernel.h>
#include <zephyr/mgmt/mcumgr/grp/img_mgmt/img_mgmt.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/mgmt/mcumgr/transport/smp_bt.h>
#include <zephyr/sys/byteorder.h>

#include "battery.h"
#include "button.h"
#include "led.h"
#include "prefs.h"
#include "prefs_service.h"
#include "sys.h"

#define NAME "PocketTap Wartung"

#define IDLE_TIMEOUT  K_MINUTES(5)  /* ohne Verbindung */
#define TOTAL_TIMEOUT K_MINUTES(30) /* auch verbunden: ein vergessener Browser-Tab kostet Batterie */
#define BLINK_PERIOD  K_SECONDS(3)

/* Beim Hochladen blinkt die LED durchgehend, bis so lange kein Datenpaket mehr kam. */
#define UPLOAD_IDLE_MS 2000

#define ADV_INTERVAL 0x00A0 /* 100 ms */

static const struct bt_data adv_data[] = {
	BT_DATA_BYTES(BT_DATA_FLAGS, BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR),
	BT_DATA_BYTES(BT_DATA_UUID128_ALL, SMP_BT_SVC_UUID_VAL),
};

static const struct bt_data scan_data[] = {
	BT_DATA(BT_DATA_NAME_COMPLETE, NAME, sizeof(NAME) - 1),
};

static void leave(struct k_work *work)
{
	sys_reboot_into(SYS_MODE_REMOTE);
}

static int identity;

static void advertise(struct k_work *work)
{
	struct bt_le_adv_param param =
		BT_LE_ADV_PARAM_INIT(BT_LE_ADV_OPT_CONN, ADV_INTERVAL, ADV_INTERVAL, NULL);
	int err;

	param.id = identity;
	err = bt_le_adv_start(&param, adv_data, ARRAY_SIZE(adv_data), scan_data, ARRAY_SIZE(scan_data));

	if (err && err != -EALREADY) {
		(void)k_work_schedule(k_work_delayable_from_work(work), K_SECONDS(1));
	}
}

static void blink(struct k_work *work)
{
	led_blink(2);
	(void)k_work_schedule(k_work_delayable_from_work(work), BLINK_PERIOD);
}

static void upload_idle(struct k_work *work)
{
	led_busy(false);
}

static K_WORK_DELAYABLE_DEFINE(idle_work, leave);
static K_WORK_DELAYABLE_DEFINE(total_work, leave);
static K_WORK_DELAYABLE_DEFINE(adv_work, advertise);
static K_WORK_DELAYABLE_DEFINE(blink_work, blink);
static K_WORK_DELAYABLE_DEFINE(upload_idle_work, upload_idle);

static void upload_active(void)
{
	(void)k_work_reschedule(&upload_idle_work, K_MSEC(UPLOAD_IDLE_MS));
	led_busy(true);
}

static void on_released(void)
{
	sys_reboot_into(SYS_MODE_REMOTE);
}

/* Erst beim Loslassen beenden: sonst zaehlt derselbe Druck nach dem Neustart als Klick. */
static const struct button_callbacks button_callbacks = {
	.released = on_released,
};

static void connected(struct bt_conn *conn, uint8_t err)
{
	if (err) {
		return;
	}
	(void)k_work_cancel_delayable(&idle_work);
	/* Kurze Intervalle ohne Latency, sonst dauert das Hochladen ewig. */
	(void)bt_conn_le_param_update(conn, BT_LE_CONN_PARAM(12, 24, 0, 400));
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	(void)k_work_reschedule(&idle_work, IDLE_TIMEOUT);
}

static void recycled(void)
{
	(void)k_work_reschedule(&adv_work, K_NO_WAIT);
}

static struct bt_conn_cb conn_callbacks = {
	.connected = connected,
	.disconnected = disconnected,
	.recycled = recycled,
};

static enum bt_security_err pairing_accept(struct bt_conn *conn,
					   const struct bt_conn_pairing_feat *const feat)
{
	return BT_SECURITY_ERR_PAIR_NOT_ALLOWED;
}

static const struct bt_conn_auth_cb auth_callbacks = {
	.pairing_accept = pairing_accept,
};

/*
 * Bestaetigt wird ein neues Image nur durch einen Tastendruck im Normalbetrieb. Das Bestaetigen
 * des inaktiven Slots sperrt Kconfig, hier folgt der aktive.
 */
static enum mgmt_cb_return guard_command(uint32_t event, enum mgmt_cb_return previous, int32_t *rc,
					 uint16_t *group, bool *abort_more, void *data,
					 size_t data_size)
{
	const struct mgmt_evt_op_cmd_arg *cmd = data;

	if (cmd->group == MGMT_GROUP_ID_IMAGE && cmd->id == IMG_MGMT_ID_STATE &&
	    cmd->op == MGMT_OP_WRITE && !boot_is_img_confirmed()) {
		*rc = MGMT_ERR_EACCESSDENIED;
		return MGMT_CB_ERROR_RC;
	}
	if (cmd->group == MGMT_GROUP_ID_IMAGE && cmd->id == IMG_MGMT_ID_UPLOAD &&
	    cmd->op == MGMT_OP_WRITE) {
		upload_active();
	}
	return MGMT_CB_OK;
}

static struct mgmt_callback command_guard = {
	.callback = guard_command,
	.event_id = MGMT_EVT_OP_CMD_RECV,
};

/* Zufaellige statische Adresse aus der Seriennummer: stabil, aber anders als im Normalbetrieb. */
static void maintenance_address(bt_addr_le_t *addr)
{
	uint32_t id[2] = {nrf_ficr_deviceid_get(NRF_FICR, 0), nrf_ficr_deviceid_get(NRF_FICR, 1)};

	addr->type = BT_ADDR_LE_RANDOM;
	sys_put_le32(id[0], &addr->a.val[0]);
	sys_put_le16((uint16_t)(id[1] ^ (id[1] >> 16)), &addr->a.val[4]);
	BT_ADDR_SET_STATIC(&addr->a);
}

int maintenance_start(void)
{
	bt_addr_le_t addr;
	int err;

	mgmt_callback_register(&command_guard);

	/*
	 * Eigene Identitaet vor bt_enable() anlegen und die gespeicherten Bluetooth-Einstellungen
	 * absichtlich NICHT laden. So bleiben Kopplung, Abo und GATT-Pruefsumme unveraendert.
	 *
	 * Identitaet 0 bleibt ungenutzt: sie ist im Speicher die des Normalbetriebs. Lehnt Zephyr
	 * eine Kopplung ab, loescht es den Schluessel zu (Identitaet, Adresse der Gegenstelle).
	 * Mit Identitaet 0 koennte so ein Geraet mit der Adresse des Handys dessen Kopplung loeschen.
	 */
	maintenance_address(&addr);
	err = bt_id_create(&addr, NULL);
	if (err < 0) {
		return err;
	}
	addr.a.val[0] ^= 1;
	identity = bt_id_create(&addr, NULL);
	if (identity < 0) {
		return identity;
	}
	err = prefs_service_register();
	if (!err) {
		err = bt_conn_cb_register(&conn_callbacks);
	}
	if (!err) {
		err = bt_conn_auth_cb_register(&auth_callbacks);
	}
	if (!err) {
		err = bt_enable(NULL);
	}
	if (!err) {
		err = bt_set_name(NAME);
	}
	if (!err) {
		err = button_init(&button_callbacks, prefs_default.click_gap_ms);
	}
	if (err) {
		return err;
	}
	bt_set_bondable(false);

	battery_start();
	(void)k_work_schedule(&idle_work, IDLE_TIMEOUT);
	(void)k_work_schedule(&total_work, TOTAL_TIMEOUT);
	(void)k_work_schedule(&adv_work, K_NO_WAIT);
	(void)k_work_schedule(&blink_work, K_NO_WAIT);
	return 0;
}
