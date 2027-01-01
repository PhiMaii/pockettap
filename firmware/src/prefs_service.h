/* Eigener GATT-Dienst fuer die Einstellungen, nur im Wartungsmodus. */
#ifndef POCKETTAP_PREFS_SERVICE_H
#define POCKETTAP_PREFS_SERVICE_H

/* Muss vor bt_enable() laufen. */
int prefs_service_register(void);

#endif
