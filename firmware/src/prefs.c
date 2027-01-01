#include "prefs.h"

#define FORMAT   1
#define FLAG_LED 0x01
#define SLEEP_SHIFT 4

const struct prefs prefs_default = {
	/* Langer Druck: in der Jackentasche meist ungewollt, daher ab Werk ohne Aktion. */
	.actions = {ACTION_PLAY_PAUSE, ACTION_NEXT, ACTION_PREVIOUS, ACTION_NONE},
	.click_gap_ms = 350,
	.led = true,
};

bool prefs_decode(struct prefs *p, const uint8_t *data, size_t len)
{
	struct prefs result;
	bool any_action = false;

	if (len != PREFS_SIZE || data[0] != FORMAT || (data[7] & 0x0F & ~FLAG_LED) != 0) {
		return false;
	}
	for (int i = 0; i < 4; i++) {
		if (data[1 + i] > ACTION_MUTE) {
			return false;
		}
		result.actions[i] = data[1 + i];
		any_action |= data[1 + i] != ACTION_NONE;
	}
	result.click_gap_ms = (uint16_t)(data[5] | data[6] << 8);
	result.led = (data[7] & FLAG_LED) != 0;
	result.sleep_hours = data[7] >> SLEEP_SHIFT;

	/* Ein Update wird erst durch einen Druck mit Aktion bestaetigt: ohne jede ginge keines mehr. */
	if (!any_action || result.click_gap_ms < PREFS_CLICK_GAP_MIN_MS ||
	    result.click_gap_ms > PREFS_CLICK_GAP_MAX_MS) {
		return false;
	}
	*p = result;
	return true;
}

void prefs_encode(const struct prefs *p, uint8_t data[PREFS_SIZE])
{
	data[0] = FORMAT;
	for (int i = 0; i < 4; i++) {
		data[1 + i] = p->actions[i];
	}
	data[5] = p->click_gap_ms & 0xFF;
	data[6] = p->click_gap_ms >> 8;
	data[7] = (uint8_t)(p->sleep_hours << SLEEP_SHIFT | (p->led ? FLAG_LED : 0));
}

enum action prefs_action(const struct prefs *p, enum gesture gesture)
{
	switch (gesture) {
	case GESTURE_CLICK_1:
		return (enum action)p->actions[0];
	case GESTURE_CLICK_2:
		return (enum action)p->actions[1];
	case GESTURE_CLICK_3:
		return (enum action)p->actions[2];
	case GESTURE_LONG:
		return (enum action)p->actions[3];
	default:
		return ACTION_NONE;
	}
}
