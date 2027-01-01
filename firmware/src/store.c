#include "store.h"

#include <zephyr/settings/settings.h>

#define KEY_PAIRING_OPEN "ptap/open"
#define KEY_PREFS        "ptap/prefs"

bool store_pairing_is_open(void)
{
	uint8_t value;

	return settings_load_one(KEY_PAIRING_OPEN, &value, sizeof(value)) > 0;
}

int store_set_pairing_open(bool open)
{
	const uint8_t value = 1;

	return open ? settings_save_one(KEY_PAIRING_OPEN, &value, sizeof(value))
		    : settings_delete(KEY_PAIRING_OPEN);
}

void store_load_prefs(struct prefs *prefs)
{
	uint8_t data[PREFS_SIZE];
	ssize_t len = settings_load_one(KEY_PREFS, data, sizeof(data));

	if (len < 0 || !prefs_decode(prefs, data, (size_t)len)) {
		*prefs = prefs_default;
	}
}

int store_save_prefs(const struct prefs *prefs)
{
	uint8_t data[PREFS_SIZE];

	prefs_encode(prefs, data);
	return settings_save_one(KEY_PREFS, data, sizeof(data));
}
