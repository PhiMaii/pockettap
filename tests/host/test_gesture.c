#include "check.h"
#include "gesture.h"

static const struct gesture_cfg cfg = {.debounce_ms = 15, .click_gap_ms = 350, .long_press_ms = 800};

/* Spielt den Zephyr-Teil nach: Flanken melden und poll() genau zu den genannten Fristen rufen. */
struct sim {
	struct gesture_state g;
	uint32_t now;
	enum gesture last;
	int count;
	uint32_t last_at;
};

static void note(struct sim *s, enum gesture r)
{
	if (r != GESTURE_NONE) {
		s->last = r;
		s->count++;
		s->last_at = s->now;
	}
}

static void sim_init_at(struct sim *s, uint32_t start)
{
	*s = (struct sim){.now = start};
	gesture_init(&s->g, &cfg);
}

static void sim_init(struct sim *s)
{
	sim_init_at(s, 1000);
}

static void advance(struct sim *s, uint32_t ms)
{
	uint32_t wait;
	int guard = 0;

	while (gesture_next_deadline(&s->g, s->now, &wait) && wait <= ms && guard++ < 1000) {
		s->now += wait;
		ms -= wait;
		note(s, gesture_poll(&s->g, s->now));
	}
	s->now += ms;
}

static void level(struct sim *s, bool l)
{
	note(s, gesture_edge(&s->g, l, s->now));
}

static void press(struct sim *s, uint32_t hold, uint32_t pause)
{
	level(s, true);
	advance(s, hold);
	level(s, false);
	advance(s, pause);
}

static enum gesture clicks(int n)
{
	struct sim s;

	sim_init(&s);
	for (int i = 0; i < n; i++) {
		press(&s, 80, 120);
	}
	advance(&s, 2000);
	CHECK_EQ(s.count, s.last == GESTURE_NONE ? 0 : 1);
	return s.last;
}

static void test_click_counts(void)
{
	CHECK_EQ(clicks(1), GESTURE_CLICK_1);
	CHECK_EQ(clicks(2), GESTURE_CLICK_2);
	CHECK_EQ(clicks(3), GESTURE_CLICK_3);
	CHECK_EQ(clicks(4), GESTURE_CLICK_4);
	CHECK_EQ(clicks(5), GESTURE_CLICK_5);
	CHECK_EQ(clicks(7), GESTURE_CLICK_7);
}

static void test_unassigned_counts_do_nothing(void)
{
	CHECK_EQ(clicks(6), GESTURE_NONE);
	CHECK_EQ(clicks(8), GESTURE_NONE);
	CHECK_EQ(clicks(256 + 1), GESTURE_NONE); /* Zaehler darf nicht ueberlaufen */
}

static void test_click_fires_one_gap_after_release(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 100, 1000);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
	CHECK_EQ(s.last_at, 1000 + 100 + 350);
}

static void test_two_slow_clicks_are_two_gestures(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 80, 400);
	CHECK_EQ(s.count, 1);
	press(&s, 80, 400);
	CHECK_EQ(s.count, 2);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_second_press_just_inside_gap_continues(void)
{
	struct sim s;

	/* Flanke 5 ms vor Ablauf: Entprellung endet erst danach, zaehlt trotzdem. */
	sim_init(&s);
	press(&s, 80, 345);
	press(&s, 80, 1000);
	CHECK_EQ(s.count, 1);
	CHECK_EQ(s.last, GESTURE_CLICK_2);
}

static void test_contact_bounce_is_one_click(void)
{
	struct sim s;

	sim_init(&s);
	for (int i = 0; i < 4; i++) {
		level(&s, true);
		advance(&s, 2);
		level(&s, false);
		advance(&s, 1);
	}
	press(&s, 80, 2);
	level(&s, true);
	advance(&s, 2);
	level(&s, false);
	advance(&s, 1000);
	CHECK_EQ(s.count, 1);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_short_glitch_is_ignored(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 5, 1000);
	CHECK_EQ(s.count, 0);
}

static void test_glitch_in_gap_does_not_lose_click(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 80, 345);
	press(&s, 8, 1000);
	CHECK_EQ(s.count, 1);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_long_press_fires_once_while_held(void)
{
	struct sim s;

	sim_init(&s);
	level(&s, true);
	advance(&s, 799);
	CHECK_EQ(s.count, 0);
	advance(&s, 1);
	CHECK_EQ(s.last, GESTURE_LONG);
	advance(&s, 60000);
	level(&s, false);
	advance(&s, 2000);
	CHECK_EQ(s.count, 1);
}

static void test_press_just_below_long_is_click(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 790, 1000);
	CHECK_EQ(s.count, 1);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_click_then_hold_is_discarded(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 80, 100);
	press(&s, 2000, 2000);
	CHECK_EQ(s.count, 0);
	press(&s, 80, 1000); /* danach geht es normal weiter */
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_click_after_long_press_works(void)
{
	struct sim s;

	sim_init(&s);
	press(&s, 1000, 100);
	press(&s, 80, 1000);
	CHECK_EQ(s.count, 2);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_idle_and_held_need_no_timer(void)
{
	struct sim s;
	uint32_t wait;

	/* Wichtig fuer die Batterie: in der Jacke gedrueckt darf nichts pollen. */
	sim_init(&s);
	CHECK_EQ(gesture_next_deadline(&s.g, s.now, &wait), false);
	level(&s, true);
	advance(&s, 5000);
	CHECK_EQ(gesture_next_deadline(&s.g, s.now, &wait), false);
	level(&s, false);
	advance(&s, 5000);
	CHECK_EQ(gesture_next_deadline(&s.g, s.now, &wait), false);
}

static void test_clock_wraparound(void)
{
	struct sim s;

	sim_init_at(&s, UINT32_MAX - 150);
	press(&s, 80, 120);
	press(&s, 80, 1000);
	CHECK_EQ(s.count, 1);
	CHECK_EQ(s.last, GESTURE_CLICK_2);
}

static void test_late_poll_still_classifies(void)
{
	struct sim s;

	/* poll() kommt verspaetet, z. B. waehrend eines Flash-Schreibvorgangs. */
	sim_init(&s);
	level(&s, true);
	s.now += 80;
	level(&s, false);
	s.now += 900;
	note(&s, gesture_poll(&s.g, s.now));
	CHECK_EQ(s.count, 1);
	CHECK_EQ(s.last, GESTURE_CLICK_1);
}

static void test_is_pressed_follows_debounced_level(void)
{
	struct sim s;

	sim_init(&s);
	level(&s, true);
	CHECK_EQ(gesture_is_pressed(&s.g), false);
	advance(&s, 15);
	CHECK_EQ(gesture_is_pressed(&s.g), true);
	level(&s, false);
	advance(&s, 15);
	CHECK_EQ(gesture_is_pressed(&s.g), false);
}

int main(void)
{
	RUN(test_click_counts);
	RUN(test_unassigned_counts_do_nothing);
	RUN(test_click_fires_one_gap_after_release);
	RUN(test_two_slow_clicks_are_two_gestures);
	RUN(test_second_press_just_inside_gap_continues);
	RUN(test_contact_bounce_is_one_click);
	RUN(test_short_glitch_is_ignored);
	RUN(test_glitch_in_gap_does_not_lose_click);
	RUN(test_long_press_fires_once_while_held);
	RUN(test_press_just_below_long_is_click);
	RUN(test_click_then_hold_is_discarded);
	RUN(test_click_after_long_press_works);
	RUN(test_idle_and_held_need_no_timer);
	RUN(test_clock_wraparound);
	RUN(test_late_poll_still_classifies);
	RUN(test_is_pressed_follows_debounced_level);
	return checks_failed ? 1 : 0;
}
