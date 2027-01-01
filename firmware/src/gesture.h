/*
 * Gestenerkennung: reine C-Logik ohne Zephyr, testbar auf dem PC.
 *
 * Zeiten sind Millisekunden aus einem laufenden 32-Bit-Zaehler, ein Ueberlauf ist erlaubt.
 * Der Aufrufer meldet jede Pegelaenderung mit gesture_edge() und ruft gesture_poll() auf,
 * sobald die von gesture_next_deadline() genannte Zeit erreicht ist.
 */
#ifndef POCKETTAP_GESTURE_H
#define POCKETTAP_GESTURE_H

#include <stdbool.h>
#include <stdint.h>

enum gesture {
	GESTURE_NONE = 0,
	GESTURE_CLICK_1,
	GESTURE_CLICK_2,
	GESTURE_CLICK_3,
	GESTURE_CLICK_4,
	GESTURE_CLICK_5,
	GESTURE_CLICK_7,
	GESTURE_LONG,
};

struct gesture_cfg {
	uint16_t debounce_ms;   /* Pegel muss so lange stabil sein */
	uint16_t click_gap_ms;  /* Pause nach dem Loslassen, die eine Klickfolge beendet */
	uint16_t long_press_ms; /* ab dieser Dauer zaehlt ein Druck als lang */
};

struct gesture_state {
	struct gesture_cfg cfg;
	uint32_t raw_since;
	uint32_t pressed_at;
	uint32_t released_at;
	uint8_t clicks;
	bool raw;
	bool pressed;
	bool long_done;
};

void gesture_init(struct gesture_state *g, const struct gesture_cfg *cfg);

/* Pegelaenderung melden. Liefert eine Geste, falls dadurch eine faellig war. */
enum gesture gesture_edge(struct gesture_state *g, bool level, uint32_t now);

/* Abgelaufene Fristen auswerten. */
enum gesture gesture_poll(struct gesture_state *g, uint32_t now);

/* Wartezeit bis zum naechsten noetigen gesture_poll(). false = es ist nichts offen. */
bool gesture_next_deadline(const struct gesture_state *g, uint32_t now, uint32_t *wait_ms);

/* Entprellter Zustand des Tasters. */
bool gesture_is_pressed(const struct gesture_state *g);

#endif
