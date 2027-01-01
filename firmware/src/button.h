/* Taster: Interrupts annehmen und als Gesten melden. Rueckrufe laufen in der System-Workqueue. */
#ifndef POCKETTAP_BUTTON_H
#define POCKETTAP_BUTTON_H

#include "gesture.h"

struct button_callbacks {
	void (*gesture)(enum gesture gesture); /* darf NULL sein */
	void (*released)(void);                /* nach jedem entprellten Loslassen, darf NULL sein */
};

/* click_gap_ms: so lange Pause nach dem Loslassen beendet eine Klickfolge. */
int button_init(const struct button_callbacks *callbacks, uint16_t click_gap_ms);

#endif
