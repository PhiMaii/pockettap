/* Zeichnet den Batterieverlauf. Gerechnet wird in battery.js. */
import { LOCALE, percent, t } from "../lang.js";
import { dayTicks } from "./battery.js";

const HEIGHT = 200;
const PAD = { left: 52, right: 56, top: 14, bottom: 28 }; /* rechts ist Platz fuer "100 %" */
const LEVELS = [0, 50, 100];

function svg(tag, attributes, text = "") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.textContent = text;
  return node;
}

export class BatteryChart {
  #box; /* enthaelt <svg> und .tip */
  #list = [];
  #points = [];
  #active = -1;

  constructor(box) {
    this.#box = box;
    const plot = box.querySelector("svg");
    new ResizeObserver(() => this.#draw()).observe(box);
    plot.addEventListener("pointermove", (e) => {
      const x = e.clientX - plot.getBoundingClientRect().left;
      const distance = (p) => Math.abs(p.x - x);
      this.#select(this.#points.reduce((best, p, i, all) => (distance(p) < distance(all[best]) ? i : best), 0));
    });
    for (const type of ["pointerleave", "blur"]) plot.addEventListener(type, () => this.#select(-1));
    plot.addEventListener("focus", () => this.#select(this.#points.length - 1));
    plot.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step || this.#points.length === 0) return;
      e.preventDefault();
      this.#select(Math.min(Math.max(this.#active + step, 0), this.#points.length - 1));
    });
  }

  show(list) {
    this.#list = list;
    this.#draw();
  }

  #draw() {
    const width = this.#box.clientWidth;
    if (width === 0) return;
    const list = this.#list;
    const now = new Date();
    const ticks = dayTicks(list[0]?.time ?? now, list.at(-1)?.time ?? now, width < 480 ? 3 : 5);
    const [start, end] = [ticks[0], ticks.at(-1)];
    const right = width - PAD.right;
    const x = (time) => PAD.left + ((time - start) / (end - start)) * (right - PAD.left);
    const y = (level) => HEIGHT - PAD.bottom - (level / 100) * (HEIGHT - PAD.top - PAD.bottom);
    this.#points = list.map((r) => ({ ...r, x: x(r.time), y: y(r.percent) }));

    const format = end - start > 300 * 86400000 ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" };
    const nodes = LEVELS.flatMap((level) => [
      svg("line", { class: "grid", x1: PAD.left, x2: right, y1: y(level), y2: y(level) }),
      svg("text", { x: PAD.left - 10, y: y(level) + 5, "text-anchor": "end" }, percent(level)),
    ]);
    nodes.push(...ticks.map((day) => svg("text", { x: x(day), y: HEIGHT - 6, "text-anchor": "middle" },
      day.toLocaleDateString(LOCALE, format))));

    /* Jede Batterie ist eine eigene Linie */
    const path = this.#points.map((p) => `${p.fresh ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("");
    nodes.push(svg("line", { class: "cross", y1: PAD.top, y2: y(0) }), svg("path", { class: "curve", d: path }));
    /* Viele Messungen: nur noch Anfang und Ende jeder Batterie, sonst wird es ein Klumpen */
    const crowded = list.length > width / 24;
    this.#points.forEach((p, i, all) => {
      const edge = p.fresh || i === all.length - 1 || all[i + 1].fresh;
      if (edge || !crowded) nodes.push(svg("circle", { class: "dot", cx: p.x, cy: p.y, r: 5 }));
    });
    nodes.push(svg("circle", { class: "dot big", r: 7 }));
    const last = this.#points.at(-1);
    if (last) nodes.push(svg("text", { class: "value", x: last.x + 11, y: last.y + 6 }, percent(last.percent)));
    const plot = this.#box.querySelector("svg");
    plot.setAttribute("height", HEIGHT);
    plot.setAttribute("tabindex", last ? 0 : -1);
    plot.replaceChildren(...nodes);
    this.#select(-1);
  }

  #select(index) {
    this.#active = index;
    const point = this.#points[index];
    const tip = this.#box.querySelector(".tip");
    this.#box.toggleAttribute("data-active", Boolean(point));
    if (!point) return;
    const cross = this.#box.querySelector(".cross");
    cross.setAttribute("x1", point.x);
    cross.setAttribute("x2", point.x);
    const big = this.#box.querySelector(".big");
    big.setAttribute("cx", point.x);
    big.setAttribute("cy", point.y);
    tip.querySelector("b").textContent = percent(point.percent);
    tip.querySelector("span").textContent = point.time.toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" })
      + (point.fresh && index > 0 ? t(", neue Batterie", ", new battery") : "");
    /* neben den Punkt, auf die Seite mit mehr Platz */
    const onLeft = point.x > this.#box.clientWidth / 2;
    tip.style.left = onLeft ? "auto" : `${point.x + 14}px`;
    tip.style.right = onLeft ? `${this.#box.clientWidth - point.x + 14}px` : "auto";
  }
}
