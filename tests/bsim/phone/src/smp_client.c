/* Kleiner SMP-Client: genau das, was spaeter die Webseite tut, mit Fehlversuchen dazu. */
#include "phone.h"

#include <string.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/printk.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/byteorder.h>

#define OP_READ  0
#define OP_WRITE 2
#define GROUP_OS    0
#define GROUP_IMAGE 1
#define CHUNK 180

static struct bt_conn *conn;
static uint16_t handle;
static uint8_t seq;
static uint8_t rsp[1024];
static size_t rsp_len;
static K_SEM_DEFINE(rsp_sem, 0, 1);

static uint8_t req[512];
static size_t req_len;

static uint8_t on_notify(struct bt_conn *c, struct bt_gatt_subscribe_params *params,
			 const void *data, uint16_t len)
{
	if (data == NULL) {
		return BT_GATT_ITER_STOP;
	}
	CHECK(rsp_len + len <= sizeof(rsp));
	memcpy(&rsp[rsp_len], data, len);
	rsp_len += len;
	if (rsp_len >= 8 && rsp_len >= 8 + sys_get_be16(&rsp[2])) {
		k_sem_give(&rsp_sem);
	}
	return BT_GATT_ITER_CONTINUE;
}

static struct bt_gatt_subscribe_params sub = {.notify = on_notify, .value = BT_GATT_CCC_NOTIFY};

void smp_client_start(struct bt_conn *c, uint16_t value_handle, uint16_t ccc_handle)
{
	conn = c;
	handle = value_handle;
	sub.value_handle = value_handle;
	sub.ccc_handle = ccc_handle;
	CHECK(bt_gatt_subscribe(conn, &sub) == 0);
	k_sleep(K_MSEC(500));
}

/* --- CBOR von Hand, nur die noetigen Typen --- */
static void head(uint8_t major, uint32_t v)
{
	uint8_t m = major << 5;

	if (v < 24) {
		req[req_len++] = m | v;
	} else if (v < 256) {
		req[req_len++] = m | 24;
		req[req_len++] = v;
	} else {
		req[req_len++] = m | 26;
		sys_put_be32(v, &req[req_len]);
		req_len += 4;
	}
}

static void text(const char *s)
{
	head(3, strlen(s));
	memcpy(&req[req_len], s, strlen(s));
	req_len += strlen(s);
}

static void bytes(const uint8_t *d, size_t n)
{
	head(2, n);
	memcpy(&req[req_len], d, n);
	req_len += n;
}

static void begin(uint8_t op, uint16_t group, uint8_t id, uint8_t entries)
{
	memset(req, 0, 8);
	req[0] = op;
	sys_put_be16(group, &req[4]);
	req[6] = ++seq;
	req[7] = id;
	req_len = 8;
	head(5, entries);
}

static void transact(void)
{
	int err;

	sys_put_be16(req_len - 8, &req[2]);
	rsp_len = 0;
	k_sem_reset(&rsp_sem);
	do {
		err = bt_gatt_write_without_response(conn, handle, req, req_len, false);
		if (err == -ENOMEM) {
			k_sleep(K_MSEC(5));
		}
	} while (err == -ENOMEM);
	CHECK(err == 0, "(err %d)", err);
	CHECK(k_sem_take(&rsp_sem, K_SECONDS(20)) == 0, "keine SMP-Antwort");
	CHECK(rsp[6] == seq);
}

/* Zahl hinter einem Schluessel suchen, sonst fallback */
static int32_t number(const char *key, int32_t fallback)
{
	size_t n = strlen(key);

	for (size_t i = 8; i + n + 1 < rsp_len; i++) {
		const uint8_t *v = &rsp[i + 1 + n];

		if (rsp[i] != (0x60 | n) || memcmp(&rsp[i + 1], key, n) != 0) {
			continue;
		}
		switch (v[0]) {
		case 24:
			return v[1];
		case 25:
			return sys_get_be16(&v[1]);
		case 26:
			return sys_get_be32(&v[1]);
		default:
			return v[0] < 24 ? v[0] : fallback;
		}
	}
	return fallback;
}

int smp_state_write(const uint8_t *hash, bool confirm)
{
	begin(OP_WRITE, GROUP_IMAGE, 0, hash ? 2 : 1);
	if (hash) {
		text("hash");
		bytes(hash, 32);
	}
	text("confirm");
	req[req_len++] = confirm ? 0xF5 : 0xF4;
	transact();
	return number("rc", 0);
}

void smp_read_last_hash(uint8_t hash[32])
{
	static const uint8_t key[] = {0x64, 'h', 'a', 's', 'h', 0x58, 0x20};
	bool found = false;

	begin(OP_READ, GROUP_IMAGE, 0, 0);
	transact();
	for (size_t i = 8; i + sizeof(key) + 32 <= rsp_len; i++) {
		if (memcmp(&rsp[i], key, sizeof(key)) == 0) {
			memcpy(hash, &rsp[i + sizeof(key)], 32);
			found = true;
		}
	}
	CHECK(found, "kein Image-Hash in der Antwort");
}

void smp_upload(uint32_t size)
{
	const struct flash_area *fa;
	uint8_t data[CHUNK];
	uint32_t off = 0;
	int64_t start = k_uptime_get();

	CHECK(flash_area_open(PARTITION_ID(slot1_partition), &fa) == 0);
	while (off < size) {
		uint32_t n = MIN(size - off, sizeof(data));

		CHECK(flash_area_read(fa, off, data, n) == 0);
		begin(OP_WRITE, GROUP_IMAGE, 1, off == 0 ? 3 : 2);
		if (off == 0) {
			text("len");
			head(0, size);
		}
		text("off");
		head(0, off);
		text("data");
		bytes(data, n);
		transact();
		CHECK(number("rc", 0) == 0, "Upload rc %d bei %u", number("rc", 0), off);
		CHECK(number("off", -1) == off + n, "Offset %d", number("off", -1));
		off += n;
	}
	flash_area_close(fa);
	printk("PHONE upload %u Bytes in %d ms\n", size, (int)(k_uptime_get() - start));
}

void smp_reset(void)
{
	begin(OP_WRITE, GROUP_OS, 5, 0);
	transact();
	CHECK(number("rc", 0) == 0);
}
