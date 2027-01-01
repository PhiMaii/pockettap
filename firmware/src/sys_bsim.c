/*
 * Ersatz fuer sys.c in der Simulation. BabbleSim kann nicht neu starten: der Prozess endet mit
 * einer Meldung, und das Testskript startet ihn mit demselben Flash-Inhalt erneut.
 */
#include "sys.h"

#include <stdbool.h>
#include <stdlib.h>

#include <cmdline.h>
#include <posix_native_task.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/printk.h>

extern void nsi_exit(int exit_code);

static bool start_in_maintenance;

static void add_options(void)
{
	static struct args_struct_t options[] = {
		{.is_switch = true,
		 .option = "maintenance",
		 .type = 'b',
		 .dest = (void *)&start_in_maintenance,
		 .descript = "Im Wartungsmodus starten"},
		ARG_TABLE_ENDMARKER,
	};

	native_add_command_line_opts(options);
}

NATIVE_TASK(add_options, PRE_BOOT_1, 1);

enum sys_mode sys_take_mode(void)
{
	return start_in_maintenance ? SYS_MODE_MAINTENANCE : SYS_MODE_REMOTE;
}

void sys_reboot_into(enum sys_mode mode)
{
	printk("SIM reboot %s nach %d ms\n", mode == SYS_MODE_MAINTENANCE ? "maintenance" : "remote",
	       (int)k_uptime_get());
	nsi_exit(0);
}

/* Hier landet der Reset-Befehl aus der Ferne. */
void sys_arch_reboot(int type)
{
	sys_reboot_into(SYS_MODE_REMOTE);
}

void sys_watchdog_start(void)
{
}
