#include "remote.h"

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/dfu/mcuboot.h>
#include <zephyr/kernel.h>
#include <zephyr/mgmt/mcumgr/transport/smp_bt.h>
#include <zephyr/settings/settings.h>

#include "action.h"
#include "battery.h"
#include "button.h"
#include "hid.h"
#include "led.h"
#include "prefs.h"
#include "store.h"
#include "sys.h"

#define PENDING_MS 6000 /* so lange wird ein Druck ohne Verbindung gemerkt */
#define RETRY_MS   100
#define ACK_POLL_MS 20  /* so oft wird geprueft, ob der Druck beim Handy ankam */

#define ADV_FAST_MS      30000
#define ADV_FAST_INTERVAL 0x0020 /* 20 ms */
#define ADV_SLOW_INTERVAL 0x0664 /* 1022,5 ms */

/* So lange darf ein unverschluesselter Gast die einzige Verbindung belegen. */
#define SECURITY_TIMEOUT_PAIRED_MS   10000
#define SECURITY_TIMEOUT_UNPAIRED_MS 60000

/* So lange wartet eine neue Kopplung auf die Bestaetigung am Knopf. */
#define PAIRING_PRESS_MS 25000

static struct bt_conn *current_conn;

/* Aendern kann sie nur der Wartungsmodus, danach startet der Knopf neu. */
static struct prefs prefs;

static struct {
	enum action action; /* ACTION_NONE = nichts offen */
	int64_t deadline;
	uint32_t id;
	bool in_flight;
} pending;

static bool off; /* mit 4x ausgeschaltet: kein Funk, bis 4x ihn wieder einschaltet */
static bool asleep; /* Auto-Sleep: kein Funk bis zum naechsten Druck */
static bool key_down; /* dem Handy gemeldet, aber noch nicht wieder losgelassen */
static atomic_t handed_over_id;
static int64_t adv_fast_until;
static bool adv_running;
static atomic_t pairing_waits; /* neue Kopplung wartet auf einen Druck */
static bool pairing_marked;    /* Vermerk steht im Flash, siehe store.h */

static const struct bt_data adv_data[] = {
	BT_DATA_BYTES(BT_DATA_FLAGS, BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR),
	BT_DATA_BYTES(BT_DATA_GAP_APPEARANCE, BT_BYTES_LIST_LE16(CONFIG_BT_DEVICE_APPEARANCE)),
	BT_DATA_BYTES(BT_DATA_UUID16_ALL, BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL),
		      BT_UUID_16_ENCODE(BT_UUID_BAS_VAL)),
};

static const struct bt_data scan_data[] = {
	BT_DATA(BT_DATA_NAME_COMPLETE, CONFIG_BT_DEVICE_NAME, sizeof(CONFIG_BT_DEVICE_NAME) - 1),
};

static void send_pending(struct k_work *work);
static void release(struct k_work *work);
static void advertise(struct k_work *work);
static void security_timeout(struct k_work *work);
static void pairing_expired(struct k_work *work);
static void fall_asleep(struct k_work *work);

static K_WORK_DELAYABLE_DEFINE(send_work, send_pending);
static K_WORK_DELAYABLE_DEFINE(release_work, release);
static K_WORK_DELAYABLE_DEFINE(adv_work, advertise);
static K_WORK_DELAYABLE_DEFINE(security_work, security_timeout);
static K_WORK_DELAYABLE_DEFINE(pairing_work, pairing_expired);
static K_WORK_DELAYABLE_DEFINE(sleep_work, fall_asleep);

/* --- Kopplung --- */

static void found_bond(const struct bt_bond_info *info, void *user_data)
{
	*(bool *)user_data = true;
}

static bool is_paired(void)
{
	bool found = false;

	bt_foreach_bond(BT_ID_DEFAULT, found_bond, &found);
	return found;
}

/* Ein Handy ist genug: ein neues kommt erst nach dem Loeschen mit 7x zum Zug. */
static enum bt_security_err pairing_accept(struct bt_conn *conn,
					   const struct bt_conn_pairing_feat *const feat)
{
	if (is_paired()) {
		return BT_SECURITY_ERR_PAIR_NOT_ALLOWED;
	}
	/* Nur schreiben, wenn noetig: sonst koennten Fremde mit Anfragen den Flash abnutzen. */
	if (!pairing_marked && store_set_pairing_open(true) != 0) {
		return BT_SECURITY_ERR_UNSPECIFIED;
	}
	pairing_marked = true;
	return BT_SECURITY_ERR_SUCCESS;
}

static const struct bt_conn_auth_cb auth_callbacks = {
	.pairing_accept = pairing_accept,
};

/*
 * Das Handy ist gekoppelt, gilt aber erst nach einem Druck am Knopf. Zephyr koennte auch vorher
 * fragen (pairing_confirm). Dann wartet das Handy aber auf eine Antwort, zeigt sein Fenster erst
 * nach dem Druck und gibt womoeglich vorher auf.
 */
static void pairing_complete(struct bt_conn *conn, bool bonded)
{
	(void)atomic_set(&pairing_waits, 1);
	led_busy(true);
	(void)k_work_reschedule(&pairing_work, K_MSEC(PAIRING_PRESS_MS));
}

static struct bt_conn_auth_info_cb auth_info_callbacks = {
	.pairing_complete = pairing_complete,
};

/* true, wenn wirklich eine Kopplung gewartet hat */
static bool pairing_wait_end(void)
{
	(void)k_work_cancel_delayable(&pairing_work);
	if (!atomic_set(&pairing_waits, 0)) {
		return false;
	}
	led_busy(false);
	return true;
}

/* Der Vermerk bleibt stehen. Ohne Kopplung stoert er nicht, und die naechste braucht ihn. */
static void forget_phone(void)
{
	(void)pairing_wait_end();
	(void)bt_unpair(BT_ID_DEFAULT, NULL);
}

static void approve_phone(void)
{
	(void)pairing_wait_end();
	(void)store_set_pairing_open(false);
	pairing_marked = false;
}

static void pairing_expired(struct k_work *work)
{
	if (atomic_get(&pairing_waits)) {
		forget_phone();
	}
}

static void security_timeout(struct k_work *work)
{
	if (current_conn && bt_conn_get_security(current_conn) < BT_SECURITY_L2) {
		(void)bt_conn_disconnect(current_conn, BT_HCI_ERR_AUTH_FAIL);
	}
}

/* --- Werbung --- */

static void advertise(struct k_work *work)
{
	int64_t fast_left = adv_fast_until - k_uptime_get();
	uint32_t interval = fast_left > 0 ? ADV_FAST_INTERVAL : ADV_SLOW_INTERVAL;
	int err;

	if (current_conn || off || asleep) {
		return;
	}

	(void)bt_le_adv_stop();
	adv_running = false;
	err = bt_le_adv_start(BT_LE_ADV_PARAM(BT_LE_ADV_OPT_CONN, interval, interval, NULL),
			      adv_data, ARRAY_SIZE(adv_data), scan_data, ARRAY_SIZE(scan_data));
	adv_running = err == 0;
	if (err) {
		(void)k_work_schedule(&adv_work, K_SECONDS(1));
	} else if (fast_left > 0) {
		(void)k_work_schedule(&adv_work, K_MSEC(fast_left));
	}
}

static void advertise_fast(void)
{
	bool already_fast = adv_fast_until > k_uptime_get();

	adv_fast_until = k_uptime_get() + ADV_FAST_MS;
	if (!already_fast) {
		(void)k_work_reschedule(&adv_work, K_NO_WAIT);
	}
}

/* --- Aus, ein und Auto-Sleep --- */

/*
 * Der Chip laeuft weiter, nur der Funk schweigt: das braucht kaum mehr als ganz aus, und der Taster
 * erkennt weiterhin ganze Klickfolgen. Nach Neustart oder Batteriewechsel ist der Knopf wieder ein.
 */
static void radio_off(void)
{
	pending.action = ACTION_NONE;
	(void)k_work_cancel_delayable(&adv_work);
	(void)bt_le_adv_stop();
	adv_running = false;
	if (current_conn) {
		(void)bt_conn_disconnect(current_conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
	}
}

static void radio_on(void)
{
	adv_fast_until = 0; /* sonst haelt advertise_fast() die Werbung fuer schon laufend */
	advertise_fast();
}

/* Ein Druck hat etwas bewirkt: falls noetig aufwachen, und die Frist beginnt von vorn. */
static void stay_awake(void)
{
	if (asleep) {
		asleep = false;
		radio_on();
	}
	if (prefs.sleep_hours > 0) {
		(void)k_work_reschedule(&sleep_work, K_HOURS(prefs.sleep_hours));
	}
}

static void fall_asleep(struct k_work *work)
{
	if (atomic_get(&pairing_waits)) {
		(void)k_work_schedule(&sleep_work, K_MINUTES(1));
		return;
	}
	asleep = true; /* zuerst: recycled() und connected() richten sich danach */
	radio_off();
}

static void switch_off(void)
{
	off = true; /* zuerst, wie in fall_asleep() */
	(void)k_work_cancel_delayable(&sleep_work);
	radio_off();
	led_glow();
}

static void switch_on(void)
{
	off = false;
	asleep = false;
	radio_on();
	stay_awake();
	led_blink(4);
}

/* --- Tastendruecke senden --- */

/* Das Paket liegt beim Funkteil. Erst ab jetzt zaehlt es zu den unbestaetigten. */
static void handed_over(struct bt_conn *conn, void *user_data)
{
	atomic_set(&handed_over_id, (atomic_val_t)POINTER_TO_UINT(user_data));
	(void)k_work_reschedule(&send_work, K_NO_WAIT);
}

/*
 * Ein frisch eingespieltes Image gilt erst, wenn ein Tastendruck wirklich beim Handy ankam.
 * Sonst holt MCUboot beim naechsten Neustart die alte Version zurueck.
 */
static void confirm_image(void)
{
	if (!boot_is_img_confirmed()) {
		(void)boot_write_img_confirmed();
	}
}

static void release(struct k_work *work)
{
	if (!key_down || !hid_is_ready(current_conn)) {
		return;
	}
	if (hid_release(current_conn) == 0) {
		key_down = false;
	} else {
		(void)k_work_schedule(&release_work, K_MSEC(RETRY_MS));
	}
}

static void send_pending(struct k_work *work)
{
	int64_t left = pending.deadline - k_uptime_get();

	if (pending.action == ACTION_NONE) {
		return;
	}

	if (pending.in_flight && (uint32_t)atomic_get(&handed_over_id) == pending.id &&
	    hid_all_received(current_conn)) {
		pending.action = ACTION_NONE;
		(void)k_work_reschedule(&release_work, K_NO_WAIT);
		if (prefs.led) {
			led_blink(1);
		}
		confirm_image();
		return;
	}

	if (pending.in_flight) {
		/* Unterwegs. Reisst die Verbindung ab, setzt disconnected() in_flight zurueck. */
		(void)k_work_reschedule(&send_work, K_MSEC(ACK_POLL_MS));
		return;
	}

	if (left <= 0) {
		pending.action = ACTION_NONE;
		return;
	}

	if (!atomic_get(&pairing_waits) && hid_is_ready(current_conn)) {
		/* Vorige Taste zuerst loslassen, sonst geht die neue in ihr unter. */
		if (key_down && hid_release(current_conn) == 0) {
			key_down = false;
		}
		if (!key_down && hid_press(current_conn, pending.action, handed_over,
					   UINT_TO_POINTER(pending.id)) == 0) {
			key_down = true;
			pending.in_flight = true;
			(void)k_work_reschedule(&send_work, K_MSEC(ACK_POLL_MS));
			return;
		}
	}

	/* Getrennt: das naechste Verbindungsereignis meldet sich selbst. */
	(void)k_work_reschedule(&send_work, K_MSEC(current_conn ? MIN(left, RETRY_MS) : left));
}

static void on_gesture(enum gesture gesture)
{
	enum action action;

	if (gesture == GESTURE_CLICK_5) {
		sys_reboot_into(SYS_MODE_MAINTENANCE);
		return;
	}

	if (off) {
		if (gesture == GESTURE_CLICK_4) {
			switch_on();
		} else if (gesture != GESTURE_LONG && prefs.led) {
			led_glow(); /* zeigt: ich bin aus */
		}
		return;
	}

	/* Wer einen schlafenden Knopf fuer ausgeschaltet haelt, soll ihn mit 4x auch einschalten. */
	if (asleep && gesture == GESTURE_CLICK_4) {
		switch_on();
		return;
	}

	if (gesture == GESTURE_CLICK_7) {
		stay_awake();
		pending.action = ACTION_NONE;
		forget_phone();
		led_blink(7);
		advertise_fast();
		return;
	}

	if (atomic_get(&pairing_waits)) {
		/* Ein langer Druck passiert in der Tasche leicht von selbst, 4x heisst ausschalten. */
		if (gesture != GESTURE_LONG && gesture != GESTURE_CLICK_4) {
			pending.action = ACTION_NONE; /* dieser Druck ist keine Musiktaste */
			approve_phone();
			stay_awake();
		}
		return;
	}

	if (gesture == GESTURE_CLICK_4) {
		switch_off();
		return;
	}

	action = prefs_action(&prefs, gesture);
	if (action == ACTION_NONE) {
		return;
	}

	stay_awake();
	pending.action = action;
	pending.deadline = k_uptime_get() + PENDING_MS;
	pending.id++;
	pending.in_flight = false;
	if (!current_conn) {
		advertise_fast();
	}
	(void)k_work_reschedule(&send_work, K_NO_WAIT);
}

static const struct button_callbacks button_callbacks = {
	.gesture = on_gesture,
};

/* --- Verbindung --- */

static void connected(struct bt_conn *conn, uint8_t err)
{
	adv_running = false; /* eine Verbindung beendet die Werbung */
	if (err) {
		return; /* recycled() startet die Werbung neu */
	}
	current_conn = bt_conn_ref(conn);
	if (off || asleep) {
		/* Das Handy war einen Moment schneller als das Ausschalten. */
		(void)bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		return;
	}
	(void)k_work_cancel_delayable(&adv_work);
	(void)k_work_reschedule(&security_work, K_MSEC(is_paired() ? SECURITY_TIMEOUT_PAIRED_MS
								   : SECURITY_TIMEOUT_UNPAIRED_MS));
	if (is_paired()) {
		(void)bt_conn_set_security(conn, BT_SECURITY_L2);
	}
	/* Sonst koppelt das Handy selbst, sobald ihm der HID-Dienst das Lesen verweigert. */
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	if (conn != current_conn) {
		return;
	}
	bt_conn_unref(current_conn);
	current_conn = NULL;
	(void)k_work_cancel_delayable(&security_work);
	(void)k_work_cancel_delayable(&release_work);
	key_down = false;
	/* Nicht bestaetigt angekommen: nach dem Wiederverbinden erneut senden. */
	pending.in_flight = false;
	(void)k_work_reschedule(&send_work, K_NO_WAIT);
	adv_fast_until = k_uptime_get() + ADV_FAST_MS;
}

/*
 * Erst jetzt ist das Verbindungsobjekt frei, vorher schlaegt bt_le_adv_start() fehl.
 * Achtung: auch bt_le_adv_stop() in advertise() fuehrt hierher. Ohne die Abfrage wuerden sich
 * beide endlos gegenseitig aufrufen.
 */
static void recycled(void)
{
	if (!adv_running) {
		(void)k_work_reschedule(&adv_work, K_NO_WAIT);
	}
}

static void security_changed(struct bt_conn *conn, bt_security_t level, enum bt_security_err err)
{
	if (err) {
		return; /* security_timeout() trennt */
	}
	(void)k_work_reschedule(&send_work, K_NO_WAIT);
}

static struct bt_conn_cb conn_callbacks = {
	.connected = connected,
	.disconnected = disconnected,
	.recycled = recycled,
	.security_changed = security_changed,
};

int remote_start(void)
{
	int err;

	/*
	 * Zephyr meldet den Update-Dienst beim Start selbst an. Im Normalbetrieb muss er weg,
	 * sonst kann ihn jeder in Reichweite benutzen. Klappt das nicht, startet Bluetooth nicht.
	 */
	err = smp_bt_unregister();
	if (!err) {
		err = hid_register();
	}
	if (!err) {
		err = bt_conn_cb_register(&conn_callbacks);
	}
	if (!err) {
		err = bt_conn_auth_cb_register(&auth_callbacks);
	}
	if (!err) {
		err = bt_conn_auth_info_cb_register(&auth_info_callbacks);
	}
	if (!err) {
		err = bt_enable(NULL);
	}
	if (!err) {
		err = settings_load();
	}
	if (!err) {
		store_load_prefs(&prefs);
	}
	if (!err) {
		/* Neustart vor der Bestaetigung: die Kopplung gilt nicht. */
		pairing_marked = store_pairing_is_open();
		if (pairing_marked) {
			forget_phone();
		}
	}
	if (!err) {
		/* Der Wartungsmodus hat den Namen womoeglich geaendert. */
		err = bt_set_name(CONFIG_BT_DEVICE_NAME);
	}
	if (!err) {
		err = button_init(&button_callbacks, prefs.click_gap_ms);
	}
	if (err) {
		return err;
	}

	battery_start();
	advertise_fast();
	stay_awake();
	return 0;
}
