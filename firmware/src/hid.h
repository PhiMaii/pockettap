/* HID over GATT, nur Consumer Control (Medientasten). */
#ifndef POCKETTAP_HID_H
#define POCKETTAP_HID_H

#include <stdbool.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>

#include "action.h"

/* Muss vor bt_enable() laufen. */
int hid_register(void);

/* Verschluesselt verbunden und Benachrichtigungen abonniert? */
bool hid_is_ready(struct bt_conn *conn);

/* sent heisst nur: an den Funkteil uebergeben. Ob es ankam, sagt danach hid_all_received(). */
int hid_press(struct bt_conn *conn, enum action action, bt_gatt_complete_func_t sent,
	      void *user_data);
int hid_release(struct bt_conn *conn);

/* Hat das Handy alles, was an den Funkteil ging, auf Funkebene bestaetigt? */
bool hid_all_received(struct bt_conn *conn);

#endif
