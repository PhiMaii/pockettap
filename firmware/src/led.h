#ifndef POCKETTAP_LED_H
#define POCKETTAP_LED_H

#include <stdbool.h>
#include <stdint.h>

void led_init(void);

/* Blinkt count-mal kurz und ersetzt ein laufendes Blinken. */
void led_blink(uint8_t count);

/* Leuchtet einmal eine Sekunde lang: der Knopf ist aus. */
void led_glow(void);

/* Schnelles Dauerblinken: es laeuft gerade etwas, oder der Knopf wartet auf einen Druck. */
void led_busy(bool on);

#endif
