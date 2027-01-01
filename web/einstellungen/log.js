/* Protokoll im Speicher dieses Browsers. Es wird nirgendwohin gesendet. */

import { t } from "../lang.js";

const KEY = "pockettap-log";
const LIMIT = 500;

/* Deutsches Excel trennt mit Semikolon, englisches mit Komma */
const SEPARATOR = t(";", ",");

const two = (n) => String(n).padStart(2, "0");

export function formatTime(t) {
  return `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} `
    + `${two(t.getHours())}:${two(t.getMinutes())}:${two(t.getSeconds())}`;
}

function csvField(text) {
  /* Excel wuerde solche Felder als Formel ausfuehren */
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /["\r\n]/.test(safe) || safe.includes(SEPARATOR) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export class Log {
  entries = []; /* neueste zuerst: { time, event, details } */
  #storage;

  constructor(storage) {
    this.#storage = storage;
    try {
      this.entries = JSON.parse(storage.getItem(KEY) ?? "[]").map((e) => ({ ...e, time: new Date(e.time) }));
    } catch {
      /* unlesbar oder gesperrt: leer anfangen */
    }
  }

  add(event, details = "", time = new Date()) {
    this.entries = [{ time, event, details }, ...this.entries].slice(0, LIMIT);
    this.#save();
  }

  clear() {
    this.entries = [];
    this.#save();
  }

  toCsv() {
    const rows = this.entries.toReversed().map((e) => [formatTime(e.time), e.event, e.details]);
    const head = t(["Zeit", "Ereignis", "Einzelheiten"], ["Time", "Event", "Details"]);
    return `\ufeff${[head, ...rows].map((row) => row.map(csvField).join(SEPARATOR)).join("\r\n")}\r\n`;
  }

  #save() {
    try {
      this.#storage.setItem(KEY, JSON.stringify(this.entries));
    } catch {
      /* gesperrt oder voll: dann nur bis zum Schliessen der Seite */
    }
  }
}
