/*
 * Einstellungen des Nutzers: reine C-Logik ohne Zephyr, testbar auf dem PC.
 *
 * Dieselben 8 Bytes stehen im Flash und gehen per Bluetooth an die Webseite:
 *   0    Formatversion, derzeit 1
 *   1-4  Aktion (enum action) fuer 1x, 2x, 3x, langen Druck
 *   5-6  Klick-Tempo in ms, little endian: so lange Pause beendet eine Klickfolge
 *   7    Bit 0: LED blinkt nach einem angekommenen Druck
 *        Bits 4-7: nach so vielen Stunden ohne Druck einschlafen, 0 = nie (ab 0.4.0)
 */
#ifndef POCKETTAP_PREFS_H
#define POCKETTAP_PREFS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "action.h"
#include "gesture.h"

#define PREFS_SIZE 8

/* Kuerzer, und 5x fuer den Wartungsmodus gelingt nicht mehr sicher. */
#define PREFS_CLICK_GAP_MIN_MS 250
#define PREFS_CLICK_GAP_MAX_MS 600

struct prefs {
	uint8_t actions[4]; /* 1x, 2x, 3x, lang */
	uint16_t click_gap_ms;
	bool led;
	uint8_t sleep_hours; /* 0 = nie */
};

extern const struct prefs prefs_default;

/* false = ungueltig, *p bleibt dann unveraendert. */
bool prefs_decode(struct prefs *p, const uint8_t *data, size_t len);
void prefs_encode(const struct prefs *p, uint8_t data[PREFS_SIZE]);

/* 4x, 5x und 7x sind fest vergeben und haben hier keine Aktion. */
enum action prefs_action(const struct prefs *p, enum gesture gesture);

#endif
