/* Gestenerkennung fuer den virtuellen Knopf, gleiche Regeln wie firmware/src/gesture.c */

export const CLICK_GAP = 350; /* so lange wartet der Knopf auf den naechsten Klick */
export const LONG_PRESS = 800;

export class Gestures {
  clicks = 0;
  #report;
  #timer;
  #held = false; /* gedrueckt und noch nicht als "lang" gewertet */

  /* report bekommt die Zahl der Klicks oder "long" */
  constructor(report) {
    this.#report = report;
  }

  down() {
    clearTimeout(this.#timer);
    this.#held = true;
    this.#timer = setTimeout(() => {
      const alone = this.clicks === 0;
      this.cancel();
      if (alone) this.#report("long");
    }, LONG_PRESS);
  }

  up() {
    if (!this.#held) return;
    clearTimeout(this.#timer);
    this.#held = false;
    this.clicks++;
    this.#timer = setTimeout(() => {
      const clicks = this.clicks;
      this.cancel();
      this.#report(clicks);
    }, CLICK_GAP);
  }

  cancel() {
    clearTimeout(this.#timer);
    this.#held = false;
    this.clicks = 0;
  }
}
