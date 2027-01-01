#include "battery_level.h"
#include "check.h"

static void test_limits(void)
{
	CHECK_EQ(battery_level_percent(3300), 100);
	CHECK_EQ(battery_level_percent(3000), 100);
	CHECK_EQ(battery_level_percent(2000), 0);
	CHECK_EQ(battery_level_percent(0), 0);
	CHECK_EQ(battery_level_percent(-5), 0);
}

static void test_curve_points(void)
{
	CHECK_EQ(battery_level_percent(2900), 42);
	CHECK_EQ(battery_level_percent(2740), 18);
	CHECK_EQ(battery_level_percent(2440), 6);
	CHECK_EQ(battery_level_percent(2100), 0);
	CHECK_EQ(battery_level_percent(2950), 71);
}

static void test_never_rises_when_voltage_falls(void)
{
	int last = 100;

	for (int mv = 3300; mv >= 1900; mv--) {
		int p = battery_level_percent(mv);

		if (p > last) {
			CHECK_EQ(p, last);
			return;
		}
		last = p;
	}
	CHECK_EQ(last, 0);
}

int main(void)
{
	RUN(test_limits);
	RUN(test_curve_points);
	RUN(test_never_rises_when_voltage_falls);
	return checks_failed ? 1 : 0;
}
