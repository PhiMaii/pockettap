/* Ladezustand einer CR2032 aus ihrer Spannung: reine C-Logik, testbar auf dem PC. */
#ifndef POCKETTAP_BATTERY_LEVEL_H
#define POCKETTAP_BATTERY_LEVEL_H

#include <stdint.h>

uint8_t battery_level_percent(int32_t millivolt);

#endif
