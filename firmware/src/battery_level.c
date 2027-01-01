#include "battery_level.h"

#include <stddef.h>

/* Stuetzpunkte der fuer CR2032 ueblichen Entladekurve, dazwischen linear. */
static const struct {
	int16_t mv;
	uint8_t percent;
} curve[] = {
	{3000, 100}, {2900, 42}, {2740, 18}, {2440, 6}, {2100, 0},
};

uint8_t battery_level_percent(int32_t millivolt)
{
	if (millivolt >= curve[0].mv) {
		return 100;
	}
	for (size_t i = 1; i < sizeof(curve) / sizeof(curve[0]); i++) {
		if (millivolt >= curve[i].mv) {
			int32_t span_mv = curve[i - 1].mv - curve[i].mv;
			int32_t span_percent = curve[i - 1].percent - curve[i].percent;

			return curve[i].percent + (millivolt - curve[i].mv) * span_percent / span_mv;
		}
	}
	return 0;
}
