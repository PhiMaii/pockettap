#include <string.h>

#include "check.h"
#include "prefs.h"

/* Version, 1x, 2x, 3x, lang, Klick-Tempo (2 Bytes, little endian), Schalter */
static const uint8_t defaults[PREFS_SIZE] = {1, 1, 2, 3, 0, 0x5E, 0x01, 1};

static bool accepts(size_t at, uint8_t value)
{
	uint8_t data[PREFS_SIZE];
	struct prefs p;

	memcpy(data, defaults, sizeof(data));
	data[at] = value;
	return prefs_decode(&p, data, sizeof(data));
}

static void test_defaults(void)
{
	uint8_t data[PREFS_SIZE];

	prefs_encode(&prefs_default, data);
	CHECK_EQ(memcmp(data, defaults, sizeof(data)), 0);
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_CLICK_1), ACTION_PLAY_PAUSE);
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_CLICK_2), ACTION_NEXT);
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_CLICK_3), ACTION_PREVIOUS);
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_LONG), ACTION_NONE);
	CHECK_EQ(prefs_default.click_gap_ms, 350);
	CHECK_EQ(prefs_default.led, true);
	CHECK_EQ(prefs_default.sleep_hours, 0);
}

static void test_fixed_gestures_have_no_action(void)
{
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_NONE), ACTION_NONE);
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_CLICK_5), ACTION_NONE);
	CHECK_EQ(prefs_action(&prefs_default, GESTURE_CLICK_7), ACTION_NONE);
}

static void test_round_trip(void)
{
	const uint8_t data[PREFS_SIZE] = {1, 4, 5, 0, 6, 0x58, 0x02, 0x80};
	uint8_t again[PREFS_SIZE];
	struct prefs p;

	CHECK_EQ(prefs_decode(&p, data, sizeof(data)), true);
	CHECK_EQ(prefs_action(&p, GESTURE_CLICK_1), ACTION_VOLUME_UP);
	CHECK_EQ(prefs_action(&p, GESTURE_CLICK_2), ACTION_VOLUME_DOWN);
	CHECK_EQ(prefs_action(&p, GESTURE_CLICK_3), ACTION_NONE);
	CHECK_EQ(prefs_action(&p, GESTURE_LONG), ACTION_MUTE);
	CHECK_EQ(p.click_gap_ms, 600);
	CHECK_EQ(p.led, false);
	CHECK_EQ(p.sleep_hours, 8);
	prefs_encode(&p, again);
	CHECK_EQ(memcmp(data, again, sizeof(data)), 0);
}

static void test_rejects_bad_values(void)
{
	struct prefs p = prefs_default;
	const uint8_t nothing[PREFS_SIZE] = {1, 0, 0, 0, 0, 0x5E, 0x01, 1};

	CHECK_EQ(prefs_decode(&p, defaults, PREFS_SIZE - 1), false);
	CHECK_EQ(prefs_decode(&p, defaults, 0), false);
	CHECK_EQ(accepts(0, 0), false);
	CHECK_EQ(accepts(0, 2), false);
	for (int at = 1; at <= 4; at++) {
		CHECK_EQ(accepts(at, 6), true);
		CHECK_EQ(accepts(at, 7), false);
	}
	CHECK_EQ(accepts(7, 0x12), false);
	CHECK_EQ(accepts(7, 0xF1), true);
	/* Ohne jede Aktion liesse sich nie wieder ein Update bestaetigen */
	CHECK_EQ(prefs_decode(&p, nothing, sizeof(nothing)), false);
	/* Abgelehntes veraendert nichts */
	CHECK_EQ(memcmp(&p, &prefs_default, sizeof(p)), 0);
}

static void test_click_gap_limits(void)
{
	static const struct {
		int ms;
		bool ok;
	} cases[] = {{0, false}, {249, false}, {250, true}, {600, true}, {601, false}, {65535, false}};

	for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
		uint8_t data[PREFS_SIZE];
		struct prefs p;

		memcpy(data, defaults, sizeof(data));
		data[5] = cases[i].ms & 0xFF;
		data[6] = cases[i].ms >> 8;
		CHECK_EQ(prefs_decode(&p, data, sizeof(data)), cases[i].ok);
	}
}

int main(void)
{
	RUN(test_defaults);
	RUN(test_fixed_gestures_have_no_action);
	RUN(test_round_trip);
	RUN(test_rejects_bad_values);
	RUN(test_click_gap_limits);
	return checks_failed ? 1 : 0;
}
