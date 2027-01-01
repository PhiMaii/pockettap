#include "sys.h"

#include <hal/nrf_power.h>
#include <zephyr/device.h>
#include <zephyr/drivers/watchdog.h>
#include <zephyr/fatal.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/reboot.h>

#define GPREGRET2_INDEX   1
#define MAINTENANCE_MAGIC 0x4D

/* Laenger als ein kompletter Image-Tausch in MCUboot, denn der Watchdog laeuft dabei weiter. */
#define WATCHDOG_TIMEOUT_MS 120000
#define WATCHDOG_FEED_MS    50000

static const struct device *const wdt = DEVICE_DT_GET(DT_ALIAS(watchdog0));
static int wdt_channel;

enum sys_mode sys_take_mode(void)
{
	uint8_t flag = nrf_power_gpregret_get(NRF_POWER, GPREGRET2_INDEX);

	nrf_power_gpregret_set(NRF_POWER, GPREGRET2_INDEX, 0);
	return flag == MAINTENANCE_MAGIC ? SYS_MODE_MAINTENANCE : SYS_MODE_REMOTE;
}

void sys_reboot_into(enum sys_mode mode)
{
	nrf_power_gpregret_set(NRF_POWER, GPREGRET2_INDEX,
			       mode == SYS_MODE_MAINTENANCE ? MAINTENANCE_MAGIC : 0);
	sys_reboot(SYS_REBOOT_COLD);
}

/* Zephyrs Vorgabe waere Anhalten. Ein Knopf ohne Reset-Taste muss neu starten. */
void k_sys_fatal_error_handler(unsigned int reason, const struct arch_esf *esf)
{
	ARG_UNUSED(reason);
	ARG_UNUSED(esf);
	sys_reboot(SYS_REBOOT_COLD);
}

/* Gefuettert wird aus der System-Workqueue: haengt sie, greift der Watchdog. */
static void feed(struct k_work *work)
{
	(void)wdt_feed(wdt, wdt_channel);
	(void)k_work_schedule(k_work_delayable_from_work(work), K_MSEC(WATCHDOG_FEED_MS));
}

static K_WORK_DELAYABLE_DEFINE(feed_work, feed);

void sys_watchdog_start(void)
{
	const struct wdt_timeout_cfg cfg = {
		.window = {.min = 0, .max = WATCHDOG_TIMEOUT_MS},
		.flags = WDT_FLAG_RESET_SOC,
	};

	if (!device_is_ready(wdt)) {
		return;
	}
	wdt_channel = wdt_install_timeout(wdt, &cfg);
	if (wdt_channel < 0 || wdt_setup(wdt, WDT_OPT_PAUSE_HALTED_BY_DBG) != 0) {
		return;
	}
	(void)k_work_schedule(&feed_work, K_NO_WAIT);
}
