#include "button.h"

#include <zephyr/drivers/gpio.h>
#include <zephyr/kernel.h>

struct edge {
	uint32_t time;
	bool level;
};

static const struct gpio_dt_spec button = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);

/* Zeitstempel kommen aus dem Interrupt: Flash-Zugriffe koennen die Workqueue aufhalten. */
K_MSGQ_DEFINE(edges, sizeof(struct edge), 32, 4);

static struct gesture_state state;
static const struct button_callbacks *cb;
static struct gpio_callback gpio_cb;

static void process(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(process_work, process);

static void report(enum gesture gesture, bool was_pressed)
{
	if (was_pressed && !gesture_is_pressed(&state) && cb->released) {
		cb->released();
	}
	if (gesture != GESTURE_NONE && cb->gesture) {
		cb->gesture(gesture);
	}
}

static void feed(const struct edge *e)
{
	bool was_pressed = gesture_is_pressed(&state);

	report(gesture_edge(&state, e->level, e->time), was_pressed);
}

static void process(struct k_work *work)
{
	struct edge e;
	uint32_t wait;
	bool was_pressed;

	while (k_msgq_get(&edges, &e, K_NO_WAIT) == 0) {
		feed(&e);
	}

	/* Falls Flanken verloren gingen: mit dem tatsaechlichen Pegel abgleichen. */
	e.time = k_uptime_get_32();
	e.level = gpio_pin_get_dt(&button) > 0;
	feed(&e);

	was_pressed = gesture_is_pressed(&state);
	report(gesture_poll(&state, k_uptime_get_32()), was_pressed);

	if (gesture_next_deadline(&state, k_uptime_get_32(), &wait)) {
		(void)k_work_reschedule(k_work_delayable_from_work(work), K_MSEC(wait));
	}
}

static void on_edge(const struct device *port, struct gpio_callback *callback, uint32_t pins)
{
	struct edge e = {
		.time = k_uptime_get_32(),
		.level = gpio_pin_get_dt(&button) > 0,
	};

	(void)k_msgq_put(&edges, &e, K_NO_WAIT);
	(void)k_work_reschedule(&process_work, K_NO_WAIT);
}

int button_init(const struct button_callbacks *callbacks, uint16_t click_gap_ms)
{
	const struct gesture_cfg cfg = {
		.debounce_ms = 15,
		.click_gap_ms = click_gap_ms,
		.long_press_ms = 800,
	};
	int err;

	cb = callbacks;
	gesture_init(&state, &cfg);

	if (!gpio_is_ready_dt(&button)) {
		return -ENODEV;
	}
	err = gpio_pin_configure_dt(&button, GPIO_INPUT);
	if (err) {
		return err;
	}
	gpio_init_callback(&gpio_cb, on_edge, BIT(button.pin));
	err = gpio_add_callback(button.port, &gpio_cb);
	if (err) {
		return err;
	}
	return gpio_pin_interrupt_configure_dt(&button, GPIO_INT_EDGE_BOTH);
}
