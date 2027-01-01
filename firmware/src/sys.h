/* Betriebsart ueber einen Neustart hinweg, Neustart bei Absturz, Watchdog. */
#ifndef POCKETTAP_SYS_H
#define POCKETTAP_SYS_H

enum sys_mode {
	SYS_MODE_REMOTE,
	SYS_MODE_MAINTENANCE,
};

/* Gewuenschte Betriebsart lesen und sofort loeschen: nach einem Absturz gilt wieder REMOTE. */
enum sys_mode sys_take_mode(void);

void sys_reboot_into(enum sys_mode mode);

void sys_watchdog_start(void);

#endif
