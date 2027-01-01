/* Was ein Druck am Handy ausloesen kann. */
#ifndef POCKETTAP_ACTION_H
#define POCKETTAP_ACTION_H

/* Die Werte stehen im Flash und im GATT-Dienst: nie umnummerieren, nur anhaengen. */
enum action {
	ACTION_NONE = 0,
	ACTION_PLAY_PAUSE = 1,
	ACTION_NEXT = 2,
	ACTION_PREVIOUS = 3,
	ACTION_VOLUME_UP = 4,
	ACTION_VOLUME_DOWN = 5,
	ACTION_MUTE = 6,
};

#endif
