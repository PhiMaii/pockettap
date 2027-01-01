/* Datenformate des Knopfs: Einstellungen, Update-Datei, CBOR. Ohne Bluetooth und ohne Oberflaeche. */
import { t } from "../lang.js";

export const NAME = "PocketTap Wartung";

export const UUID = {
  prefsService: "b1f50001-6d0c-4c5e-9a57-2f3e8c71d4a0",
  prefs: "b1f50002-6d0c-4c5e-9a57-2f3e8c71d4a0",
  smpService: "8d53dc1d-1db7-4cd3-868b-8a527460aa84",
  smp: "da2e7828-fbce-4e01-ae9e-261174997c48",
  batteryService: "0000180f-0000-1000-8000-00805f9b34fb",
  battery: "00002a19-0000-1000-8000-00805f9b34fb",
  infoService: "0000180a-0000-1000-8000-00805f9b34fb",
  version: "00002a26-0000-1000-8000-00805f9b34fb",
};

/* --- Einstellungen, siehe firmware/src/prefs.h --- */

/* Die Stelle ist die Nummer der Aktion in firmware/src/action.h */
export const ACTIONS = t(["Nichts", "Play / Pause", "Nächster Titel", "Vorheriger Titel", "Lauter", "Leiser", "Stumm"],
  ["Nothing", "Play / Pause", "Next track", "Previous track", "Volume up", "Volume down", "Mute"]);
export const CLICK_GAP = { min: 250, max: 600 };
export const DEFAULT_PREFS = { actions: [1, 2, 3, 0], clickGap: 350, led: true, sleep: 0 };

export function encodePrefs({ actions, clickGap, led, sleep }) {
  if (actions.every((a) => a === 0)) {
    throw new Error(t("Mindestens eine Geste braucht eine Aktion. Sonst könntest du kein Update mehr bestätigen.",
      "At least one gesture needs an action. Otherwise you could no longer confirm an update."));
  }
  return Uint8Array.of(1, ...actions, clickGap & 255, clickGap >> 8, (sleep << 4) | (led ? 1 : 0));
}

export function decodePrefs(data) {
  if (data.length !== 8 || data[0] !== 1) {
    throw new Error(t("Die Firmware ist neuer als diese Seite. Bitte die Seite aktualisieren.",
      "The firmware is newer than this page. Please reload the page."));
  }
  return {
    actions: [...data.slice(1, 5)], clickGap: data[5] | (data[6] << 8),
    led: (data[7] & 1) === 1, sleep: data[7] >> 4, /* Stunden, 0 = nie */
  };
}

/*
 * Stelle der ersten Geste, mit der sich ein Update auf version bestaetigen laesst.
 * Kennt diese Firmware die Einstellungen nicht, gelten die ab Werk.
 */
export function confirmGesture(prefs, version) {
  const kept = prefs && compareVersions(version, prefs.sleep ? "0.4.0" : "0.2.0") >= 0;
  return (kept ? prefs : DEFAULT_PREFS).actions.findIndex((action) => action !== 0);
}

/* --- Update-Datei: signiertes MCUboot-Image --- */

const SLOT_SIZE = 0x36000;

/* Prueft nur, ob die Datei heil ist. Die Signatur prueft der Knopf selbst. */
export async function parseImage(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 32 || view.getUint32(0, true) !== 0x96f3b83d) {
    throw new Error(t("Das ist keine PocketTap-Update-Datei.", "This is not a PocketTap update file."));
  }
  const end = view.getUint16(8, true) + view.getUint16(10, true) + view.getUint32(12, true);
  if (data.length > SLOT_SIZE) throw new Error(t("Die Update-Datei ist zu groß für den Knopf.", "The update file is too big for the button."));
  if (data.length < end + 4) throw new Error(t("Die Update-Datei ist unvollständig.", "The update file is incomplete."));
  const version = `${data[20]}.${data[21]}.${view.getUint16(22, true)}`;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data.slice(0, end)));
  const entry = [0x10, 0, 0x20, 0, ...hash];
  for (let at = end; at + entry.length <= data.length; at++) {
    if (entry.every((byte, i) => data[at + i] === byte)) return { data, version, hash };
  }
  throw new Error(t("Die Update-Datei ist beschädigt (Prüfsumme).", "The update file is damaged (checksum)."));
}

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

export const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

/* --- CBOR (RFC 8949), nur was das Update-Protokoll braucht --- */

export function cborEncode(value) {
  const out = [];
  const head = (major, n) => {
    if (n < 24) out.push((major << 5) | n);
    else if (n < 0x100) out.push((major << 5) | 24, n);
    else if (n < 0x10000) out.push((major << 5) | 25, n >> 8, n & 255);
    else out.push((major << 5) | 26, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255);
  };
  const write = (v) => {
    if (typeof v === "boolean") out.push(v ? 0xf5 : 0xf4);
    else if (typeof v === "number") head(0, v);
    else if (typeof v === "string") {
      const text = new TextEncoder().encode(v);
      head(3, text.length);
      out.push(...text);
    } else if (v instanceof Uint8Array) {
      head(2, v.length);
      out.push(...v);
    } else if (Array.isArray(v)) {
      head(4, v.length);
      v.forEach(write);
    } else {
      const entries = Object.entries(v).filter(([, item]) => item !== undefined);
      head(5, entries.length);
      entries.forEach((entry) => entry.forEach(write));
    }
  };
  write(value);
  return Uint8Array.from(out);
}

export function cborDecode(data) {
  let at = 0;
  const END = Symbol("Ende");
  const take = (n) => {
    if (at + n > data.length) throw new Error(t("Antwort des Knopfs ist unvollständig.", "The button’s reply is incomplete."));
    at += n;
    return data.subarray(at - n, at);
  };
  const read = () => {
    const [first] = take(1);
    const [major, info] = [first >> 5, first & 31];
    if (first === 0xff) return END;
    let n = info;
    if (info >= 24 && info <= 27) n = take(1 << (info - 24)).reduce((sum, byte) => sum * 256 + byte, 0);
    else if (info === 31) n = Infinity;
    const list = (add) => {
      for (let i = 0; i < n; i++) {
        const item = read();
        if (item === END) break;
        add(item);
      }
    };
    switch (major) {
      case 0: return n;
      case 1: return -1 - n;
      case 2: return take(n).slice();
      case 3: return new TextDecoder().decode(take(n));
      case 4: {
        const result = [];
        list((item) => result.push(item));
        return result;
      }
      case 5: {
        const result = {};
        list((key) => { result[key] = read(); });
        return result;
      }
      case 7: return { 20: false, 21: true }[info] ?? null;
      default: throw new Error(t("Unbekannte Antwort des Knopfs.", "Unknown reply from the button."));
    }
  };
  return read();
}
