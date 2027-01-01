#include "gesture.h"

static bool reached(uint32_t now, uint32_t deadline)
{
	return (int32_t)(now - deadline) >= 0;
}

static enum gesture from_clicks(uint8_t clicks)
{
	switch (clicks) {
	case 1:
		return GESTURE_CLICK_1;
	case 2:
		return GESTURE_CLICK_2;
	case 3:
		return GESTURE_CLICK_3;
	case 4:
		return GESTURE_CLICK_4;
	case 5:
		return GESTURE_CLICK_5;
	case 7:
		return GESTURE_CLICK_7;
	default:
		return GESTURE_NONE;
	}
}

/*
 * Genau eine Frist ist jeweils offen. Solange ein Pegelwechsel noch entprellt wird, ruhen die
 * anderen: erst danach steht fest, ob der Wechsel echt war.
 */
static bool current_deadline(const struct gesture_state *g, uint32_t *deadline)
{
	if (g->raw != g->pressed) {
		*deadline = g->raw_since + g->cfg.debounce_ms;
		return true;
	}
	if (g->pressed && !g->long_done) {
		*deadline = g->pressed_at + g->cfg.long_press_ms;
		return true;
	}
	if (!g->pressed && g->clicks > 0) {
		*deadline = g->released_at + g->cfg.click_gap_ms;
		return true;
	}
	return false;
}

static void accept_level(struct gesture_state *g)
{
	g->pressed = g->raw;
	if (g->pressed) {
		g->pressed_at = g->raw_since;
		g->long_done = false;
		return;
	}
	g->released_at = g->raw_since;
	if (!g->long_done && g->clicks < UINT8_MAX) {
		g->clicks++;
	}
}

void gesture_init(struct gesture_state *g, const struct gesture_cfg *cfg)
{
	*g = (struct gesture_state){.cfg = *cfg};
}

enum gesture gesture_poll(struct gesture_state *g, uint32_t now)
{
	uint32_t deadline;

	while (current_deadline(g, &deadline) && reached(now, deadline)) {
		enum gesture result;

		if (g->raw != g->pressed) {
			accept_level(g);
			continue;
		}

		if (g->pressed) {
			/* Klick und dann Halten ergibt keine Geste, die Folge wird verworfen. */
			result = g->clicks == 0 ? GESTURE_LONG : GESTURE_NONE;
			g->long_done = true;
		} else {
			result = from_clicks(g->clicks);
		}
		g->clicks = 0;
		if (result != GESTURE_NONE) {
			return result;
		}
	}
	return GESTURE_NONE;
}

enum gesture gesture_edge(struct gesture_state *g, bool level, uint32_t now)
{
	enum gesture result = gesture_poll(g, now);

	if (level != g->raw) {
		g->raw = level;
		g->raw_since = now;
	}
	return result;
}

bool gesture_next_deadline(const struct gesture_state *g, uint32_t now, uint32_t *wait_ms)
{
	uint32_t deadline;

	if (!current_deadline(g, &deadline)) {
		return false;
	}
	*wait_ms = reached(now, deadline) ? 0 : deadline - now;
	return true;
}

bool gesture_is_pressed(const struct gesture_state *g)
{
	return g->pressed;
}
