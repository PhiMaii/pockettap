#include "led.h"

#include <zephyr/drivers/gpio.h>
#include <zephyr/kernel.h>

#define ON_MS  15
#define OFF_MS 185
#define GLOW_MS 1000

static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static uint8_t remaining;
static bool lit;
static atomic_t busy;

static void step(struct k_work *work)
{
	if (!lit && remaining == 0 && !atomic_get(&busy)) {
		return;
	}
	lit = !lit;
	(void)gpio_pin_set_dt(&led, lit);
	if (!lit && remaining > 0) {
		remaining--;
	}
	(void)k_work_schedule(k_work_delayable_from_work(work), K_MSEC(lit ? ON_MS : OFF_MS));
}

static K_WORK_DELAYABLE_DEFINE(step_work, step);

void led_init(void)
{
	if (gpio_is_ready_dt(&led)) {
		(void)gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	}
}

void led_blink(uint8_t count)
{
	lit = false;
	remaining = count;
	(void)k_work_reschedule(&step_work, K_NO_WAIT);
}

void led_glow(void)
{
	remaining = 0;
	lit = true;
	(void)gpio_pin_set_dt(&led, 1);
	(void)k_work_reschedule(&step_work, K_MSEC(GLOW_MS));
}

void led_busy(bool on)
{
	if (atomic_set(&busy, on) == 0 && on) {
		(void)k_work_schedule(&step_work, K_NO_WAIT);
	}
}
