#ifndef PHONE_H
#define PHONE_H

#include <stdint.h>
#include <zephyr/bluetooth/conn.h>

#include "bs_tracing.h"
#include "bstests.h"

extern enum bst_result_t bst_result;

#define FAIL(...)                                                                                  \
	do {                                                                                       \
		bst_result = Failed;                                                               \
		bs_trace_error_time_line(__VA_ARGS__);                                             \
	} while (0)

#define CHECK(cond, ...)                                                                           \
	do {                                                                                       \
		if (!(cond)) {                                                                     \
			FAIL("PHONE fehlgeschlagen: " #cond " " __VA_ARGS__);                      \
		}                                                                                  \
	} while (0)

/* Hochladen, pruefen, als "test" markieren, neu starten */
void smp_client_start(struct bt_conn *conn, uint16_t value_handle, uint16_t ccc_handle);
int smp_state_write(const uint8_t *hash, bool confirm);
void smp_read_last_hash(uint8_t hash[32]);
void smp_upload(uint32_t size);
void smp_reset(void);

#endif
