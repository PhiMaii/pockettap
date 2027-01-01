/* Eigene Eintraege im dauerhaften Speicher, neben denen von Zephyrs Bluetooth-Teil. */
#ifndef POCKETTAP_STORE_H
#define POCKETTAP_STORE_H

#include <stdbool.h>

#include "prefs.h"

/*
 * Vermerk "Kopplung noch nicht am Knopf bestaetigt". Er muss vor den Schluesseln im Flash stehen:
 * so gilt eine Kopplung auch dann nicht, wenn vor der Bestaetigung der Strom ausfaellt.
 * Kopplungen aus Versionen vor 0.2.0 haben keinen Vermerk und gelten als bestaetigt.
 */
bool store_pairing_is_open(void);
int store_set_pairing_open(bool open);

/* Liefert die Werkseinstellungen, falls nichts Gueltiges gespeichert ist. */
void store_load_prefs(struct prefs *prefs);
int store_save_prefs(const struct prefs *prefs);

#endif
