/*
 * Simuliertes Handy (und PC im Wartungsmodus) fuer BabbleSim.
 * Ablauf und Erwartungen kommen ueber -argstest schluessel=wert, siehe tests/bsim/run.py.
 */
#include "phone.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/kernel.h>
#include <zephyr/mgmt/mcumgr/transport/smp_bt.h>
#include <zephyr/settings/settings.h>
#include <zephyr/sys/byteorder.h>

static struct {
	const char *expect;   /* erwartete Reports als Hex, z. B. "01000200" */
	const char *before;   /* Einstellungen als Hex: vorher im Knopf ... */
	const char *write;    /* ... und neu zu schreiben */
	int scan_at;          /* ms: ab wann gesucht wird */
	int drop_at;          /* ms: Verbindung trennen, 0 = nie. Im Test "off": spaetestens dann muss sie weg sein */
	int rescan_at;        /* ms: danach wieder suchen */
	int until;            /* ms: dann auswerten */
	int input, input_ccc; /* vom Koppeln bekannte Handles, wie sie iOS zwischenspeichert */
	int sc, sc_ccc;
	int size;             /* Groesse des Images */
	int other;            /* 1: andere Funkadresse als das gekoppelte Handy */
} arg = {.expect = ""};

static struct bt_conn *conn;
static bool allow_pairing = true;
static int pairings;
static int service_changed;
static uint8_t reports[64];
static int report_count;
static uint8_t disconnect_reason;
static bt_addr_le_t peer;
static char peer_name[32];
static bool peer_has_hid, peer_has_smp;

static K_SEM_DEFINE(connected_sem, 0, 1);
static K_SEM_DEFINE(disconnected_sem, 0, 1);
static K_SEM_DEFINE(security_sem, 0, 1);
static K_SEM_DEFINE(done_sem, 0, 1);
static enum bt_security_err security_err;

static void sleep_until(int ms)
{
	int64_t left = ms - k_uptime_get();

	if (left > 0) {
		k_sleep(K_MSEC(left));
	}
}

/* --- Verbindung --- */
static void on_connected(struct bt_conn *c, uint8_t err)
{
	CHECK(err == 0, "(Verbindungsfehler 0x%02x)", err);
	k_sem_give(&connected_sem);
}

static void on_disconnected(struct bt_conn *c, uint8_t reason)
{
	printk("PHONE getrennt nach %d ms, Grund 0x%02x\n", (int)k_uptime_get(), reason);
	disconnect_reason = reason;
	bt_conn_unref(conn);
	conn = NULL;
	k_sem_give(&disconnected_sem);
}

static void on_security(struct bt_conn *c, bt_security_t level, enum bt_security_err err)
{
	printk("PHONE Sicherheit Stufe %d, Fehler %d\n", level, err);
	security_err = err;
	k_sem_give(&security_sem);
}

static void on_params(struct bt_conn *c, uint16_t interval, uint16_t latency, uint16_t timeout)
{
	printk("PHONE params interval=%u latency=%u timeout=%u\n", interval, latency, timeout);
}

BT_CONN_CB_DEFINE(conn_cb) = {
	.connected = on_connected,
	.disconnected = on_disconnected,
	.security_changed = on_security,
	.le_param_updated = on_params,
};

static enum bt_security_err on_pairing_accept(struct bt_conn *c,
					      const struct bt_conn_pairing_feat *const feat)
{
	return allow_pairing ? BT_SECURITY_ERR_SUCCESS : BT_SECURITY_ERR_PAIR_NOT_ALLOWED;
}

static const struct bt_conn_auth_cb auth_cb = {.pairing_accept = on_pairing_accept};

static void on_paired(struct bt_conn *c, bool bonded)
{
	CHECK(bonded);
	pairings++;
}

static struct bt_conn_auth_info_cb auth_info = {.pairing_complete = on_paired};

/* --- Suche --- */
struct found {
	bool hid, smp, maintenance_name;
};

static bool parse(struct bt_data *data, void *user_data)
{
	struct found *f = user_data;
	static const uint8_t smp[] = {SMP_BT_SVC_UUID_VAL};

	if (data->type == BT_DATA_UUID16_ALL) {
		for (int i = 0; i + 1 < data->data_len; i += 2) {
			f->hid |= sys_get_le16(&data->data[i]) == BT_UUID_HIDS_VAL;
		}
	} else if (data->type == BT_DATA_UUID128_ALL) {
		f->smp |= memcmp(data->data, smp, sizeof(smp)) == 0;
	} else if (data->type == BT_DATA_NAME_COMPLETE) {
		size_t n = MIN(data->data_len, sizeof(peer_name) - 1);

		memcpy(peer_name, data->data, n);
		peer_name[n] = 0;
	}
	return true;
}

static void on_scan(const struct bt_le_scan_recv_info *info, struct net_buf_simple *buf)
{
	struct found f = {0};

	bt_data_parse(buf, parse, &f);
	if (f.hid || f.smp) {
		bt_addr_le_copy(&peer, info->addr);
		peer_has_hid = f.hid;
		peer_has_smp = f.smp;
	}
	if (peer_name[0] && (peer_has_hid || peer_has_smp)) {
		k_sem_give(&done_sem);
	}
}

static struct bt_le_scan_cb scan_cb = {.recv = on_scan};

static void connect(void)
{
	char addr[BT_ADDR_LE_STR_LEN];

	peer_name[0] = 0;
	peer_has_hid = peer_has_smp = false;
	k_sem_reset(&done_sem);
	k_sem_reset(&connected_sem);
	k_sem_reset(&security_sem);
	CHECK(bt_le_scan_start(BT_LE_SCAN_ACTIVE, NULL) == 0);
	CHECK(k_sem_take(&done_sem, K_SECONDS(20)) == 0, "Knopf nicht gefunden");
	CHECK(bt_le_scan_stop() == 0);
	bt_addr_le_to_str(&peer, addr, sizeof(addr));
	printk("PHONE gefunden %s '%s' hid=%d smp=%d\n", addr, peer_name, peer_has_hid,
	       peer_has_smp);
	CHECK(bt_conn_le_create(&peer, BT_CONN_LE_CREATE_CONN, BT_LE_CONN_PARAM_DEFAULT, &conn) ==
	      0);
	CHECK(k_sem_take(&connected_sem, K_SECONDS(10)) == 0);
	printk("PHONE verbunden nach %d ms\n", (int)k_uptime_get());
}

static void on_mtu(struct bt_conn *c, uint8_t err, struct bt_gatt_exchange_params *params)
{
	CHECK(err == 0);
	k_sem_give(&done_sem);
}

static void exchange_mtu(void)
{
	static struct bt_gatt_exchange_params params = {.func = on_mtu};

	k_sem_reset(&done_sem);
	CHECK(bt_gatt_exchange_mtu(conn, &params) == 0);
	CHECK(k_sem_take(&done_sem, K_SECONDS(10)) == 0);
	printk("PHONE MTU %u\n", bt_gatt_get_mtu(conn));
}

static void secure(void)
{
	int err = bt_conn_set_security(conn, BT_SECURITY_L2);

	CHECK(err == 0 || err == -EBUSY, "(err %d)", err);
	CHECK(k_sem_take(&security_sem, K_SECONDS(35)) == 0);
	CHECK(security_err == 0, "(Sicherheitsfehler %d)", security_err);
}

/* --- GATT --- */
static struct {
	uint16_t prefs;
	uint16_t report_map, input, input_ccc, sc, sc_ccc, smp, smp_ccc, fw_rev, battery;
	bool hid_info;
} h;
static uint16_t *next_ccc;

#define PREFS_UUID BT_UUID_DECLARE_128( \
	BT_UUID_128_ENCODE(0xb1f50002, 0x6d0c, 0x4c5e, 0x9a57, 0x2f3e8c71d4a0))

static uint8_t on_attribute(struct bt_conn *c, const struct bt_gatt_attr *attr,
			    struct bt_gatt_discover_params *params)
{
	static uint16_t ignored;

	if (!attr) {
		k_sem_give(&done_sem);
		return BT_GATT_ITER_STOP;
	}
	if (!bt_uuid_cmp(attr->uuid, BT_UUID_HIDS_REPORT_MAP)) {
		h.report_map = attr->handle;
	} else if (!bt_uuid_cmp(attr->uuid, BT_UUID_HIDS_INFO)) {
		h.hid_info = true;
	} else if (!bt_uuid_cmp(attr->uuid, BT_UUID_HIDS_REPORT)) {
		h.input = attr->handle;
		next_ccc = &h.input_ccc;
	} else if (!bt_uuid_cmp(attr->uuid, BT_UUID_GATT_SC)) {
		h.sc = attr->handle;
		next_ccc = &h.sc_ccc;
	} else if (!bt_uuid_cmp(attr->uuid, SMP_BT_CHR_UUID)) {
		h.smp = attr->handle;
		next_ccc = &h.smp_ccc;
	} else if (!bt_uuid_cmp(attr->uuid, BT_UUID_BAS_BATTERY_LEVEL)) {
		h.battery = attr->handle;
		next_ccc = &ignored;
	} else if (!bt_uuid_cmp(attr->uuid, BT_UUID_DIS_FIRMWARE_REVISION)) {
		h.fw_rev = attr->handle;
	} else if (!bt_uuid_cmp(attr->uuid, PREFS_UUID)) {
		h.prefs = attr->handle;
	} else if (!bt_uuid_cmp(attr->uuid, BT_UUID_GATT_CCC) && next_ccc) {
		*next_ccc = attr->handle;
		next_ccc = NULL;
	}
	return BT_GATT_ITER_CONTINUE;
}

static void discover(void)
{
	static struct bt_gatt_discover_params params;

	memset(&h, 0, sizeof(h));
	params = (struct bt_gatt_discover_params){
		.func = on_attribute,
		.start_handle = BT_ATT_FIRST_ATTRIBUTE_HANDLE,
		.end_handle = BT_ATT_LAST_ATTRIBUTE_HANDLE,
		.type = BT_GATT_DISCOVER_ATTRIBUTE,
	};
	k_sem_reset(&done_sem);
	CHECK(bt_gatt_discover(conn, &params) == 0);
	CHECK(k_sem_take(&done_sem, K_SECONDS(30)) == 0);
	printk("PHONE handles input=%u input_ccc=%u sc=%u sc_ccc=%u smp=%u report_map=%u\n",
	       h.input, h.input_ccc, h.sc, h.sc_ccc, h.smp, h.report_map);
}

static uint8_t read_data[64];
static uint16_t read_len;
static uint8_t att_err;

static uint8_t on_read(struct bt_conn *c, uint8_t err, struct bt_gatt_read_params *params,
		       const void *data, uint16_t len)
{
	att_err = err;
	if (!err && data) {
		CHECK(read_len + len <= sizeof(read_data));
		memcpy(&read_data[read_len], data, len);
		read_len += len;
		return BT_GATT_ITER_CONTINUE;
	}
	k_sem_give(&done_sem);
	return BT_GATT_ITER_STOP;
}

static uint8_t read_attr(uint16_t handle)
{
	static struct bt_gatt_read_params params;

	params = (struct bt_gatt_read_params){
		.func = on_read, .handle_count = 1, .single.handle = handle};
	memset(read_data, 0, sizeof(read_data));
	read_len = 0;
	k_sem_reset(&done_sem);
	CHECK(bt_gatt_read(conn, &params) == 0);
	CHECK(k_sem_take(&done_sem, K_SECONDS(10)) == 0);
	return att_err;
}

static void on_written(struct bt_conn *c, uint8_t err, struct bt_gatt_write_params *params)
{
	att_err = err;
	k_sem_give(&done_sem);
}

static uint8_t write_attr(uint16_t handle, const void *data, uint16_t len)
{
	static struct bt_gatt_write_params params;

	params = (struct bt_gatt_write_params){
		.func = on_written, .handle = handle, .data = data, .length = len};
	k_sem_reset(&done_sem);
	CHECK(bt_gatt_write(conn, &params) == 0);
	CHECK(k_sem_take(&done_sem, K_SECONDS(10)) == 0);
	return att_err;
}

static uint8_t write_ccc(uint16_t handle, uint16_t value)
{
	uint8_t data[2];

	sys_put_le16(value, data);
	return write_attr(handle, data, sizeof(data));
}

static uint8_t on_input(struct bt_conn *c, struct bt_gatt_subscribe_params *params,
			const void *data, uint16_t len)
{
	if (data) {
		CHECK(len == 1);
		CHECK(bt_conn_get_security(c) >= BT_SECURITY_L2);
		CHECK(report_count < (int)sizeof(reports));
		reports[report_count++] = *(const uint8_t *)data;
		printk("PHONE report %02x nach %d ms\n", *(const uint8_t *)data,
		       (int)k_uptime_get());
	}
	return BT_GATT_ITER_CONTINUE;
}

static uint8_t on_service_changed(struct bt_conn *c, struct bt_gatt_subscribe_params *params,
				  const void *data, uint16_t len)
{
	if (data) {
		service_changed++;
		printk("PHONE Service Changed\n");
	}
	return BT_GATT_ITER_CONTINUE;
}

static struct bt_gatt_subscribe_params input_sub = {.notify = on_input,
						    .value = BT_GATT_CCC_NOTIFY};
static struct bt_gatt_subscribe_params sc_sub = {.notify = on_service_changed,
						 .value = BT_GATT_CCC_INDICATE};

static void subscribe(void)
{
	input_sub.value_handle = h.input;
	input_sub.ccc_handle = h.input_ccc;
	sc_sub.value_handle = h.sc;
	sc_sub.ccc_handle = h.sc_ccc;
	CHECK(bt_gatt_subscribe(conn, &sc_sub) == 0);
	CHECK(bt_gatt_subscribe(conn, &input_sub) == 0);
}

/* Nur lokal zuhoeren, NICHTS an den Knopf schreiben: das Abo muss er selbst behalten haben. */
static void listen_only(const struct bt_bond_info *info, void *user_data)
{
	input_sub.value_handle = arg.input;
	input_sub.ccc_handle = arg.input_ccc;
	sc_sub.value_handle = arg.sc;
	sc_sub.ccc_handle = arg.sc_ccc;
	CHECK(bt_gatt_resubscribe(BT_ID_DEFAULT, &info->addr, &input_sub) == 0);
	CHECK(bt_gatt_resubscribe(BT_ID_DEFAULT, &info->addr, &sc_sub) == 0);
	(*(int *)user_data)++;
}

static void check_reports(void)
{
	char got[2 * sizeof(reports) + 1] = "";

	for (int i = 0; i < report_count; i++) {
		sprintf(&got[2 * i], "%02x", reports[i]);
	}
	CHECK(strcmp(got, arg.expect) == 0, "Reports '%s', erwartet '%s'", got, arg.expect);
}

static void start(void)
{
	if (arg.other) {
		bt_addr_le_t addr = {.type = BT_ADDR_LE_RANDOM,
				     .a.val = {0x42, 0x17, 0x08, 0x15, 0x47, 0xC1}};

		CHECK(bt_id_create(&addr, NULL) == BT_ID_DEFAULT);
	}
	CHECK(bt_enable(NULL) == 0);
	CHECK(settings_load() == 0);
	CHECK(bt_conn_auth_cb_register(&auth_cb) == 0);
	CHECK(bt_conn_auth_info_cb_register(&auth_info) == 0);
	bt_le_scan_cb_register(&scan_cb);
	sleep_until(arg.scan_at);
}

static void pass(void)
{
	printk("PHONE BESTANDEN\n");
	bst_result = Passed;
}

/* --- Testfaelle --- */
static void check_normal_mode_services(void)
{
	CHECK(h.hid_info && h.report_map && h.input && h.input_ccc, "HID fehlt");
	CHECK(h.battery && h.fw_rev, "Batterie oder Version fehlt");
	CHECK(h.smp == 0, "Update-Dienst ist im Normalbetrieb erreichbar!");
	CHECK(h.prefs == 0, "Einstellungen sind im Normalbetrieb erreichbar!");
}

static void test_pair(void)
{
	start();
	connect();
	CHECK(strcmp(peer_name, "PocketTap") == 0);
	CHECK(peer_has_hid && !peer_has_smp);
	secure();
	CHECK(pairings == 1);
	discover();
	check_normal_mode_services();
	CHECK(read_attr(h.report_map) == 0);
	CHECK(read_len == 35 && read_data[1] == 0x0C, "Report Map: %u Bytes", read_len);
	CHECK(read_attr(h.battery) == 0);
	CHECK(read_data[0] == 71, "Batterie %u", read_data[0]);
	subscribe();
	sleep_until(arg.until);
	CHECK(conn != NULL);
	check_reports();
	pass();
}

/* Gekoppeltes Handy kommt zurueck, ohne etwas neu einzurichten. */
static void test_return(void)
{
	int bonds = 0;

	start();
	bt_foreach_bond(BT_ID_DEFAULT, listen_only, &bonds);
	CHECK(bonds == 1);
	connect();
	secure();
	if (arg.drop_at) {
		sleep_until(arg.drop_at);
		CHECK(bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN) == 0);
		CHECK(k_sem_take(&disconnected_sem, K_SECONDS(10)) == 0);
		sleep_until(arg.rescan_at);
		connect();
		secure();
	}
	sleep_until(arg.until);
	CHECK(conn != NULL);
	CHECK(pairings == 0, "es wurde neu gekoppelt");
	CHECK(service_changed == 0, "Knopf meldet geaenderte Dienste");
	discover();
	CHECK(h.input == arg.input && h.input_ccc == arg.input_ccc, "Handles verschoben");
	check_normal_mode_services();
	check_reports();
	pass();
}

/* 4x oder langes Nichtstun schaltet den Funk aus: getrennt und nicht mehr zu finden, bis ein Druck ihn weckt. */
static void test_off(void)
{
	int bonds = 0;

	start();
	bt_foreach_bond(BT_ID_DEFAULT, listen_only, &bonds);
	CHECK(bonds == 1);
	connect();
	secure();
	CHECK(k_sem_take(&disconnected_sem, K_MSEC(arg.drop_at ? arg.drop_at : 20000)) == 0,
	      "Knopf trennt nicht");
	k_sleep(K_MSEC(500));
	peer_name[0] = 0;
	peer_has_hid = peer_has_smp = false;
	k_sem_reset(&done_sem);
	CHECK(bt_le_scan_start(BT_LE_SCAN_ACTIVE, NULL) == 0);
	sleep_until(arg.rescan_at);
	CHECK(!peer_has_hid && !peer_has_smp, "Knopf funkt, obwohl er aus ist");
	CHECK(bt_le_scan_stop() == 0);
	connect();
	secure();
	sleep_until(arg.until);
	CHECK(conn != NULL);
	CHECK(pairings == 0);
	check_reports();
	pass();
}

/* Ohne Verbindung ausgeschaltet: nichts zu hoeren, bis er wieder eingeschaltet wird. */
static void test_silent(void)
{
	start();
	CHECK(bt_le_scan_start(BT_LE_SCAN_ACTIVE, NULL) == 0);
	sleep_until(arg.rescan_at);
	CHECK(!peer_has_hid && !peer_has_smp, "Knopf funkt, obwohl er aus ist");
	CHECK(bt_le_scan_stop() == 0);
	connect();
	secure();
	pass();
}

/* Verbindung reisst ab (Kanalmodell), Handy sucht erneut. */
static void test_linkloss(void)
{
	int bonds = 0;

	start();
	bt_foreach_bond(BT_ID_DEFAULT, listen_only, &bonds);
	CHECK(bonds == 1);
	connect();
	secure();
	CHECK(k_sem_take(&disconnected_sem, K_SECONDS(60)) == 0);
	CHECK(disconnect_reason == BT_HCI_ERR_CONN_TIMEOUT);
	connect();
	secure();
	sleep_until(arg.until);
	CHECK(pairings == 0);
	check_reports();
	pass();
}

/* Handy verschwindet und kommt nicht wieder. */
static void test_lost(void)
{
	start();
	connect();
	secure();
	CHECK(k_sem_take(&disconnected_sem, K_SECONDS(60)) == 0);
	CHECK(disconnect_reason == BT_HCI_ERR_CONN_TIMEOUT);
	pass();
}

/* Fremdes Geraet ohne Kopplung. */
static void test_stranger(void)
{
	allow_pairing = false;
	start();
	connect();
	discover();
	check_normal_mode_services();
	/* Genau dieser Fehler bringt ein iPhone dazu, von sich aus zu koppeln. */
	CHECK(read_attr(h.report_map) == BT_ATT_ERR_AUTHENTICATION,
	      "Report Map unverschluesselt lesbar oder falscher Fehler 0x%02x", att_err);
	CHECK(read_attr(h.input) != 0, "Report unverschluesselt lesbar");
	CHECK(write_ccc(h.input_ccc, BT_GATT_CCC_NOTIFY) != 0, "Abo ohne Verschluesselung");
	CHECK(k_sem_take(&disconnected_sem, K_SECONDS(70)) == 0, "Fremder blockiert den Knopf");
	pass();
}

/* Fremdes Geraet will koppeln, obwohl schon ein Handy gekoppelt ist. */
static void test_intruder(void)
{
	start();
	connect();
	(void)bt_conn_set_security(conn, BT_SECURITY_L2);
	CHECK(k_sem_take(&security_sem, K_SECONDS(35)) == 0);
	CHECK(security_err != 0);
	CHECK(pairings == 0, "zweites Geraet konnte koppeln");
	pass();
}

/* Koppeln gelingt sofort, aber niemand bestaetigt es am Knopf: der vergisst das Handy wieder. */
static void test_unapproved(void)
{
	start();
	connect();
	secure();
	k_sleep(K_SECONDS(1)); /* Schluessel werden noch ausgetauscht */
	CHECK(pairings == 1);
	discover();
	subscribe();
	if (arg.until) {
		sleep_until(arg.until);
		CHECK(conn != NULL);
	} else {
		CHECK(k_sem_take(&disconnected_sem, K_SECONDS(40)) == 0, "Knopf trennt nicht");
	}
	check_reports();
	pass();
}

/* 7x: Knopf vergisst das Handy, danach geht neues Koppeln. */
static void test_unpair(void)
{
	start();
	connect();
	secure();
	CHECK(pairings == 0);
	CHECK(k_sem_take(&disconnected_sem, K_SECONDS(60)) == 0);
	CHECK(bt_unpair(BT_ID_DEFAULT, NULL) == 0);
	connect();
	secure();
	CHECK(pairings == 1);
	pass();
}

static void connect_maintenance(void)
{
	start();
	connect();
	CHECK(strcmp(peer_name, "PocketTap Wartung") == 0);
	CHECK(peer_has_smp && !peer_has_hid);
	exchange_mtu();
	discover();
	CHECK(h.smp && h.smp_ccc);
	CHECK(!h.hid_info && !h.input && !h.report_map, "HID im Wartungsmodus sichtbar");
	CHECK(h.battery && h.fw_rev);
	CHECK(read_attr(h.fw_rev) == 0);
	printk("PHONE Firmware-Version %s\n", read_data);
}

static void test_update(void)
{
	uint8_t hash[32];
	int rc;

	connect_maintenance();

	(void)bt_conn_set_security(conn, BT_SECURITY_L2);
	CHECK(k_sem_take(&security_sem, K_SECONDS(35)) == 0);
	CHECK(security_err != 0 && pairings == 0, "Wartungsmodus laesst Kopplung zu");

	smp_client_start(conn, h.smp, h.smp_ccc);
	smp_upload(arg.size);
	smp_read_last_hash(hash);

	rc = smp_state_write(hash, true);
	printk("PHONE neues Image sofort bestaetigen: rc %d\n", rc);
	CHECK(rc != 0, "Image liess sich per Funk endgueltig setzen");

	rc = smp_state_write(hash, false);
	CHECK(rc == 0, "als test markieren: rc %d", rc);
	smp_reset(); /* damit endet der Knopf-Prozess, den Neustart prueft run.py */
	pass();
}

static void expect_prefs(const uint8_t *expected)
{
	CHECK(read_attr(h.prefs) == 0 && read_len == 8, "Einstellungen nicht lesbar");
	CHECK(memcmp(read_data, expected, 8) == 0, "falsche Einstellungen im Knopf");
}

static void test_prefs(void)
{
	static const uint8_t bad[][9] = {
		{2, 1, 2, 3, 0, 0x5E, 0x01, 1}, /* unbekanntes Format */
		{1, 7, 2, 3, 0, 0x5E, 0x01, 1}, /* unbekannte Aktion */
		{1, 1, 2, 3, 0, 0x10, 0x00, 1}, /* Klick-Tempo zu kurz */
		{1, 0, 0, 0, 0, 0x5E, 0x01, 1}, /* gar keine Aktion */
		{1, 1, 2, 3, 0, 0x5E, 0x01, 3}, /* unbekannter Schalter */
	};
	uint8_t before[8], wanted[8];

	CHECK(hex2bin(arg.before, strlen(arg.before), before, sizeof(before)) == 8);
	CHECK(hex2bin(arg.write, strlen(arg.write), wanted, sizeof(wanted)) == 8);
	connect_maintenance();
	CHECK(h.prefs, "Einstellungsdienst fehlt");
	expect_prefs(before);
	for (size_t i = 0; i < ARRAY_SIZE(bad); i++) {
		CHECK(write_attr(h.prefs, bad[i], 8) == BT_ATT_ERR_VALUE_NOT_ALLOWED, "Fall %u", i);
	}
	CHECK(write_attr(h.prefs, wanted, 7) == BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
	CHECK(write_attr(h.prefs, bad[0], 9) == BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
	expect_prefs(before);
	CHECK(write_attr(h.prefs, wanted, 8) == 0);
	expect_prefs(wanted);
	pass();
}

/* Laufendes, noch unbestaetigtes Image darf per Funk nicht bestaetigt werden. */
static void test_confirm_denied(void)
{
	int rc;

	connect_maintenance();
	smp_client_start(conn, h.smp, h.smp_ccc);
	rc = smp_state_write(NULL, true);
	printk("PHONE laufendes Image bestaetigen: rc %d\n", rc);
	CHECK(rc != 0);
	pass();
}

static void parse_args(int argc, char *argv[])
{
	static const struct {
		const char *key;
		int *value;
	} numbers[] = {
		{"scan_at", &arg.scan_at}, {"drop_at", &arg.drop_at},
		{"rescan_at", &arg.rescan_at}, {"until", &arg.until},
		{"input", &arg.input}, {"input_ccc", &arg.input_ccc},
		{"sc", &arg.sc}, {"sc_ccc", &arg.sc_ccc},
		{"size", &arg.size}, {"other", &arg.other},
	};

	for (int i = 0; i < argc; i++) {
		char *eq = strchr(argv[i], '=');

		if (!eq) {
			continue;
		}
		*eq = 0;
		if (strcmp(argv[i], "expect") == 0) {
			arg.expect = eq + 1;
		} else if (strcmp(argv[i], "before") == 0) {
			arg.before = eq + 1;
		} else if (strcmp(argv[i], "write") == 0) {
			arg.write = eq + 1;
		}
		for (size_t k = 0; k < ARRAY_SIZE(numbers); k++) {
			if (strcmp(argv[i], numbers[k].key) == 0) {
				*numbers[k].value = atoi(eq + 1);
			}
		}
	}
}

static void init(void)
{
	bst_result = In_progress;
}

#define TEST(name)                                                                                 \
	{.test_id = #name, .test_descr = #name, .test_args_f = parse_args,                         \
	 .test_pre_init_f = init, .test_main_f = test_##name}

static const struct bst_test_instance tests[] = {
	TEST(pair), TEST(return), TEST(linkloss), TEST(lost), TEST(stranger), TEST(intruder), TEST(unpair),
	TEST(unapproved), TEST(prefs), TEST(off), TEST(silent),
	TEST(update), TEST(confirm_denied), BSTEST_END_MARKER,
};

static struct bst_test_list *install(struct bst_test_list *list)
{
	return bst_add_tests(list, tests);
}

bst_test_install_t test_installers[] = {install, NULL};

int main(void)
{
	bst_main();
	return 0;
}
