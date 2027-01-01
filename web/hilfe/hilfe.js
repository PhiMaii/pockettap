/* Zeigt den Schritt aus der Adresse (#name). So gehen Zurueck-Taste und Links auf einen Schritt von selbst. */
import { t } from "../lang.js";
import { STEPS } from "./steps.js";

const box = document.getElementById("step");
const make = (tag, text, more) => Object.assign(document.createElement(tag), { textContent: text }, more);
const link = (text, name) => make("a", text, { href: `#${name}` });

function show(focus) {
  const name = STEPS[location.hash.slice(1)] ? location.hash.slice(1) : "start";
  const { title, hint, answers, todo } = STEPS[name];
  const heading = make("h2", title, { tabIndex: -1 });
  const list = make(todo ? "ol" : "ul", "", { className: todo ? "todo" : "answers" });
  list.append(...(todo ?? answers).map((entry) => {
    const item = make("li", todo ? entry : "");
    if (!todo) item.append(link(...entry));
    return item;
  }));
  const ways = make("p", "", { className: "ways" });
  if (todo && name !== "rest") ways.append(link(t("Klappt immer noch nicht", "Still not working"), "rest"));
  if (name !== "start") ways.append(link(t("Von vorn anfangen", "Start over"), "start"));
  box.replaceChildren(heading, ...(hint ? [make("p", hint, { className: "note" })] : []), list, ways);
  if (!focus) return;
  heading.focus({ preventScroll: true }); /* Screenreader lesen die neue Frage vor */
  box.animate({ opacity: [0, 1] }, 200);
}

addEventListener("hashchange", () => show(true));
show(false);
