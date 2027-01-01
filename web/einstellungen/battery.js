/* Batterieverlauf aus dem Protokoll: rechnen ohne Oberflaeche, testbar auf dem PC. */
import { LOCALE, t } from "../lang.js";

/*
 * So weit muss der Stand steigen, damit es eine neue Batterie ist. Kleinere Spruenge sind normal:
 * nahe 100 % machen schon 10 mV, etwa durch Waerme, rund 6 Prozentpunkte aus.
 */
const NEW_BATTERY = 25;
const MIN_DAYS = 7;
const MIN_USED = 10;
const DAY = 86400000;

/*
 * Aelteste zuerst: { time, percent, fresh }, fresh = erste Messung einer Batterie.
 * Das Protokoll kann Eintraege beider Sprachen enthalten, siehe note("Verbunden") in app.js.
 */
export function readings(entries) {
  const list = [];
  for (const { time, event, details } of entries.toReversed()) {
    const found = ["Verbunden", "Connected"].includes(event) && /(?:Batterie|battery) (\d+) ?%/.exec(details);
    if (!found) continue;
    const percent = Number(found[1]);
    list.push({ time, percent, fresh: list.length === 0 || percent - list.at(-1).percent >= NEW_BATTERY });
  }
  return list;
}

/* Verbrauch der jetzigen Batterie. empty = voraussichtlich leer, null = noch nicht abschaetzbar */
export function outlook(list) {
  if (list.length === 0) return { since: null, used: 0, empty: null };
  const first = list.findLast((r) => r.fresh);
  const last = list.at(-1);
  const used = first.percent - last.percent;
  const span = last.time - first.time;
  const known = span >= MIN_DAYS * DAY && used >= MIN_USED;
  return {
    since: first.time, used,
    empty: known ? new Date(last.time.getTime() + (span / used) * last.percent) : null,
  };
}

/* Zum Beispiel "Mitte März 2027", mehr als drei Monate voraus nur noch der Monat */
export function roughDate(date, now = new Date()) {
  const month = date.toLocaleDateString(LOCALE, { month: "long", year: "numeric" });
  if (date - now > 90 * DAY) return month;
  const part = date.getDate() <= 10 ? t("Anfang", "early") : date.getDate() <= 20 ? t("Mitte", "mid") : t("Ende", "late");
  return `${part} ${month}`;
}

/* Mitternachten vom ersten bis nach dem letzten Tag, hoechstens count + 1 Stueck */
export function dayTicks(from, to, count) {
  const at = (n) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + n);
  let days = 1;
  while (at(days) < to) days++;
  const step = [1, 2, 7, 14, 28].find((s) => days <= s * count) ?? Math.ceil(days / count);
  return Array.from({ length: Math.ceil(days / step) + 1 }, (_, i) => at(i * step));
}
