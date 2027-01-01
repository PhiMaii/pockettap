#include <zephyr/kernel.h>

#include "led.h"
#include "maintenance.h"
#include "remote.h"
#include "sys.h"

int main(void)
{
	int err;

	sys_watchdog_start();
	led_init();

	if (sys_take_mode() == SYS_MODE_MAINTENANCE) {
		err = maintenance_start();
	} else {
		err = remote_start();
	}

	if (err) {
		/* Kurz warten, damit ein dauerhafter Fehler nicht im Sekundentakt neu startet. */
		k_sleep(K_SECONDS(10));
		sys_reboot_into(SYS_MODE_REMOTE);
	}
	return 0;
}
