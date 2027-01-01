#include "battery.h"

#include <zephyr/bluetooth/services/bas.h>
#include <zephyr/drivers/adc.h>
#include <zephyr/kernel.h>

#include "battery_level.h"

#define INTERVAL K_HOURS(1)

#if defined(CONFIG_ADC)
static const struct adc_dt_spec vdd = ADC_DT_SPEC_GET(DT_PATH(zephyr_user));

static int read_millivolt(int32_t *millivolt)
{
	int16_t sample;
	struct adc_sequence sequence = {.buffer = &sample, .buffer_size = sizeof(sample)};
	int err;

	if (!adc_is_ready_dt(&vdd)) {
		return -ENODEV;
	}
	err = adc_channel_setup_dt(&vdd);
	if (!err) {
		err = adc_sequence_init_dt(&vdd, &sequence);
	}
	if (!err) {
		err = adc_read_dt(&vdd, &sequence);
	}
	if (err) {
		return err;
	}
	*millivolt = sample;
	return adc_raw_to_millivolts_dt(&vdd, millivolt);
}
#else
/* Simulation ohne ADC */
static int read_millivolt(int32_t *millivolt)
{
	*millivolt = 2950;
	return 0;
}
#endif

static void measure(struct k_work *work)
{
	int32_t millivolt;

	if (read_millivolt(&millivolt) == 0) {
		uint8_t level = battery_level_percent(millivolt);

		if (level != bt_bas_get_battery_level()) {
			(void)bt_bas_set_battery_level(level);
		}
	}
	(void)k_work_schedule(k_work_delayable_from_work(work), INTERVAL);
}

static K_WORK_DELAYABLE_DEFINE(measure_work, measure);

void battery_start(void)
{
	(void)k_work_schedule(&measure_work, K_NO_WAIT);
}
