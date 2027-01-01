/* Aufruf: node --test tests/web/test.mjs */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { dayTicks, outlook, readings, roughDate } from "../../web/einstellungen/battery.js";
import { Button } from "../../web/einstellungen/button.js";
import { cborDecode, cborEncode, compareVersions, confirmGesture, decodePrefs, DEFAULT_PREFS, encodePrefs, parseImage }
  from "../../web/einstellungen/protocol.js";
import { Log } from "../../web/einstellungen/log.js";
import { Gestures } from "../../web/gestures.js";
import { STEPS } from "../../web/hilfe/steps.js";
import { fetchImage, loadReleases, suggestion } from "../../web/einstellungen/releases.js";
import { FakeButton, makeImage } from "./fake-button.js";

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const bytes = (text) => Uint8Array.from(Buffer.from(text, "hex"));

async function connect(options) {
  const fake = new FakeButton(options);
  return { fake, button: await Button.connect(fake.bluetooth) };
}

test("CBOR: Kodierung wie in RFC 8949", () => {
  const cases = [[0, "00"], [23, "17"], [24, "1818"], [255, "18ff"], [256, "190100"], [171292, "1a00029d1c"],
    [true, "f5"], [false, "f4"], ["off", "636f6666"], [bytes("01020304"), "4401020304"],
    [new Uint8Array(200), "58c8" + "00".repeat(200)], [{ off: 0, data: bytes("aa") }, "a2636f6666006464617461" + "41aa"]];
  for (const [value, expected] of cases) assert.equal(hex(cborEncode(value)), expected);
});

test("CBOR: auch Felder ohne Laengenangabe lesen, wie sie der Knopf schickt", () => {
  const images = bytes("bf66696d616765739fbf64736c6f740066616374697665f5ffff62726320ff");
  assert.deepEqual(cborDecode(images), { images: [{ slot: 0, active: true }], rc: -1 });
  assert.throws(() => cborDecode(bytes("58c800")), /unvollst/);
});

test("Einstellungen: gleiche Bytes wie in der Firmware", () => {
  assert.equal(hex(encodePrefs(DEFAULT_PREFS)), "01010203005e0101");
  const changed = { actions: [4, 5, 0, 6], clickGap: 600, led: false, sleep: 8 };
  assert.equal(hex(encodePrefs(changed)), "0104050006580280");
  assert.deepEqual(decodePrefs(bytes("0104050006580280")), changed);
  assert.throws(() => decodePrefs(bytes("0204050006580200")), /neuer/);
  assert.throws(() => encodePrefs({ ...changed, actions: [0, 0, 0, 0] }), /Aktion/);
});

test("Nach dem Update: die erste Geste, die in der neuen Firmware etwas bewirkt", () => {
  const prefs = (actions, sleep = 0) => ({ ...DEFAULT_PREFS, actions, sleep });
  assert.equal(confirmGesture(DEFAULT_PREFS, "0.4.0"), 0);
  assert.equal(confirmGesture(prefs([0, 0, 3, 1]), "0.4.0"), 2);
  assert.equal(confirmGesture(prefs([0, 0, 0, 6]), "0.4.0"), 3);
  /* Wo die Einstellungen nicht gelten, gilt ab Werk 1x */
  assert.equal(confirmGesture(null, "0.2.0"), 0, "bisher keine Einstellungen");
  assert.equal(confirmGesture(prefs([0, 2, 0, 0]), "0.1.2"), 0, "neue Firmware kennt keine");
  assert.equal(confirmGesture(prefs([0, 2, 0, 0], 4), "0.3.0"), 0, "neue Firmware lehnt Auto-Sleep ab");
  assert.equal(confirmGesture(prefs([0, 2, 0, 0]), "0.3.0"), 1);
});

test("Versionen vergleichen", () => {
  assert.ok(compareVersions("0.1.10", "0.1.9") > 0);
  assert.ok(compareVersions("0.1.2", "0.2.0") < 0);
  assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
});

test("Update-Datei pruefen", async () => {
  const data = await makeImage([0, 3, 7]);
  assert.equal((await parseImage(data)).version, "0.3.7");
  await assert.rejects(parseImage(new Uint8Array(100)), /keine PocketTap/);
  await assert.rejects(parseImage(data.slice(0, 3000)), /unvollst/);
  const broken = data.slice();
  broken[0x300] ^= 1;
  await assert.rejects(parseImage(broken), /beschädigt/);
  await assert.rejects(parseImage(await makeImage([1, 0, 0], 0x36000)), /zu groß/);
});

test("Verbinden liest Version, Batterie, Einstellungen", async () => {
  const { button } = await connect();
  assert.equal(button.version, "0.2.0");
  assert.equal(button.battery, 55);
  assert.equal(button.confirmed, true);
  assert.deepEqual(button.prefs, DEFAULT_PREFS);
});

test("Firmware ohne Einstellungen: nur Update moeglich", async () => {
  const { button } = await connect({ hasPrefs: false, version: "0.1.2+0" });
  assert.equal(button.prefs, null);
  assert.equal(button.version, "0.1.2");
});

test("Einstellungen speichern und im Knopf nachlesen", async () => {
  const { fake, button } = await connect();
  await button.savePrefs({ actions: [1, 2, 3, 6], clickGap: 450, led: false, sleep: 2 });
  assert.equal(hex(fake.prefs), "0101020306c20120");
  assert.equal(button.prefs.clickGap, 450);
});

test("Update: hochladen, pruefen, nur als test markieren, neu starten", async () => {
  const data = await makeImage();
  for (const mtu of [247, 185]) { /* 185: iPhone */
    const { fake, button } = await connect({ mtu });
    const progress = [];
    await button.update(await parseImage(data), (done) => progress.push(done));
    assert.deepEqual(fake.upload.data, data);
    assert.deepEqual(fake.log, ["test", "reset"]);
    assert.equal(progress.at(-1), data.length);
    assert.ok(progress.every((p, i) => i === 0 || p > progress[i - 1]));
  }
});

test("Update: kein Neustart, wenn im Knopf etwas anderes ankam", async () => {
  const { fake, button } = await connect({ corrupt: true });
  await assert.rejects(button.update(await parseImage(await makeImage()), () => {}), /stimmt nicht/);
  assert.deepEqual(fake.log, []);
});

test("Update: unbestaetigte Firmware und gleiche Datei werden vorher abgelehnt", async () => {
  const image = await parseImage(await makeImage());
  const a = await connect({ confirmed: false });
  await assert.rejects(a.button.update(image, () => {}), /noch nicht bestätigt/);
  const b = await connect({ runningHash: image.hash });
  await assert.rejects(b.button.update(image, () => {}), /läuft schon/);
  assert.equal(a.fake.upload ?? b.fake.upload, null);
});

test("Update: Verbindung reisst ab, Fehler kommt sofort statt nach Wartezeit", async () => {
  const { fake, button } = await connect({ dropAt: 2000 });
  const start = Date.now();
  await assert.rejects(button.update(await parseImage(await makeImage()), () => {}), /Verbindung/);
  assert.ok(Date.now() - start < 1000);
  assert.deepEqual(fake.log, []);
});

test("Neustart: der Knopf ist weg, bevor seine Antwort ankommt. Das ist kein Fehler", async () => {
  const { fake, button } = await connect({ delay: 20 });
  await button.update(await parseImage(await makeImage([0, 3, 0], 400)), () => {});
  assert.deepEqual(fake.log, ["test", "reset"]);
  const other = await connect();
  other.button.disconnect();
  await assert.rejects(other.button.restart(), /Verbindung/, "ohne Verbindung kann kein Neustart klappen");
});

/* --- Versionen zum Herunterladen --- */

const webFile = (path) => readFile(new URL(`../../web/einstellungen/${path}`, import.meta.url));
/* Ersatz fuer fetch(), liest aus web/ */
const fromDisk = async (path) => {
  try {
    const data = await webFile(path);
    return { ok: true, json: async () => JSON.parse(data), arrayBuffer: async () => Uint8Array.from(data).buffer };
  } catch {
    return { ok: false, status: 404 };
  }
};

test("Versionsliste: jede Datei ist da, heil und hat die angegebene Nummer", async () => {
  const releases = await loadReleases(fromDisk);
  assert.ok(releases.length > 0);
  for (const release of releases) {
    assert.equal((await fetchImage(release, fromDisk)).version, release.version);
    assert.match(release.date, /^\d{4}-\d\d-\d\d$/);
    assert.ok(release.notes);
  }
  for (const raw of JSON.parse(await webFile("firmware/versions.json"))) {
    assert.ok(raw.notes_en, "englische Beschreibung fehlt");
    assert.equal(Boolean(raw.warning), Boolean(raw.warning_en));
  }
  const files = (await readdir(new URL("../../web/einstellungen/firmware/", import.meta.url))).filter((f) => f.endsWith(".bin"));
  assert.equal(files.length, releases.length, "Datei ohne Eintrag in versions.json");
});

test("Versionsliste: neueste zuerst, auch wenn sie durcheinander steht", async () => {
  const list = ["0.1.9", "0.10.0", "0.2.0"].map((version) => ({ version }));
  const releases = await loadReleases(async () => ({ ok: true, json: async () => list }));
  assert.deepEqual(releases.map((r) => r.version), ["0.10.0", "0.2.0", "0.1.9"]);
});

test("Vorschlag nur, wenn es wirklich eine neuere Version gibt", () => {
  const releases = [{ version: "0.3.0" }, { version: "0.2.0" }];
  assert.equal(suggestion(releases, "0.2.0").version, "0.3.0");
  assert.equal(suggestion(releases, "0.1.0").version, "0.3.0");
  assert.equal(suggestion(releases, "0.3.0"), null);
  assert.equal(suggestion(releases, "0.4.0"), null, "eigener, neuerer Bau");
  assert.equal(suggestion([], "0.2.0"), null);
});

test("Herunterladen: fehlende oder falsche Datei wird abgelehnt", async () => {
  await assert.rejects(loadReleases(async () => ({ ok: false, status: 404 })), /Versionsliste/);
  await assert.rejects(fetchImage({ version: "9.9.9" }, fromDisk), /herunterladen/);
  const wrong = async () => ({ ok: true, arrayBuffer: async () => (await makeImage([0, 3, 0])).buffer });
  await assert.rejects(fetchImage({ version: "0.4.0" }, wrong), /0\.3\.0/);
});

/* --- Protokoll --- */

const memory = (start = {}) => {
  const data = { ...start };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } };
};

test("Protokoll: bleibt ueber einen Neustart der Seite erhalten, neuestes zuerst", () => {
  const storage = memory();
  const log = new Log(storage);
  log.add("Verbunden", "Firmware 0.2.0", new Date(2027, 0, 2, 9, 5));
  log.add("Getrennt", "", new Date(2027, 0, 2, 9, 6));
  const again = new Log(storage);
  assert.deepEqual(again.entries.map((e) => e.event), ["Getrennt", "Verbunden"]);
  assert.equal(again.entries[1].time.getTime(), new Date(2027, 0, 2, 9, 5).getTime());
  again.clear();
  assert.equal(new Log(storage).entries.length, 0);
});

test("Protokoll: alte Eintraege fallen heraus", () => {
  const log = new Log(memory());
  for (let i = 0; i < 520; i++) log.add("Test", String(i));
  assert.equal(log.entries.length, 500);
  assert.equal(log.entries[0].details, "519");
});

test("Protokoll: kaputter oder gesperrter Speicher legt die Seite nicht lahm", () => {
  assert.equal(new Log(memory({ "pockettap-log": "{kaputt" })).entries.length, 0);
  assert.equal(new Log(memory({ "pockettap-log": "{}" })).entries.length, 0);
  const blocked = { getItem() { throw new Error("gesperrt"); }, setItem() { throw new Error("gesperrt"); } };
  const log = new Log(blocked);
  log.add("Verbunden", "");
  assert.equal(log.entries.length, 1);
});

test("Protokoll als CSV: fuer deutsches Excel, Sonderzeichen sicher", () => {
  const log = new Log(memory());
  log.add("Update", 'a;"b"\nc', new Date(2027, 0, 2, 9, 5, 7));
  log.add("Datei", "=1+1", new Date(2027, 0, 2, 9, 6, 0));
  assert.equal(log.toCsv(), '\ufeffZeit;Ereignis;Einzelheiten\r\n2027-01-02 09:05:07;Update;"a;""b""\nc"\r\n'
    + "2027-01-02 09:06:00;Datei;'=1+1\r\n");
});

/* Protokolleintraege wie in app.js, neueste zuerst. Tage ab dem 1. Maerz 2027, 12 Uhr */
const day = (n) => new Date(2027, 2, 1 + n, 12);
const logged = (...values) => values.map(([n, percent]) => (
  { time: day(n), event: "Verbunden", details: `Firmware 0.2.0, Batterie ${percent} %` })).reverse();

test("Batterieverlauf: aus dem Protokoll, aelteste zuerst, andere Eintraege zaehlen nicht", () => {
  const entries = [{ time: day(9), event: "Update gestartet", details: "0.1.2, Batterie 5 %" },
    ...logged([0, 100], [3, 98]), { time: day(0), event: "Verbunden", details: "" }];
  assert.deepEqual(readings(entries), [
    { time: day(0), percent: 100, fresh: true }, { time: day(3), percent: 98, fresh: false }]);
  assert.deepEqual(readings([]), []);
});

test("Batterieverlauf: grosser Sprung nach oben ist eine neue Batterie, kleiner nur Schwankung", () => {
  const fresh = (...values) => readings(logged(...values)).map((r) => r.fresh);
  assert.deepEqual(fresh([0, 40], [1, 46], [2, 38], [3, 100], [4, 99]), [true, false, false, true, false]);
});

test("Batterieverlauf: Schaetzung erst nach genug Zeit und Verbrauch", () => {
  const empty = (...values) => outlook(readings(logged(...values))).empty;
  assert.equal(empty(), null);
  assert.equal(empty([0, 90]), null);
  assert.equal(empty([0, 90], [3, 60]), null, "zu kurz");
  assert.equal(empty([0, 90], [30, 85]), null, "zu wenig verbraucht");
  assert.equal(empty([0, 60], [30, 70]), null, "gestiegen");
  /* 20 Punkte in 20 Tagen, also reichen die uebrigen 70 noch 70 Tage */
  assert.equal(empty([0, 90], [5, 88], [20, 70]).toDateString(), day(90).toDateString());
});

test("Batterieverlauf: Schaetzung nur mit der jetzigen Batterie", () => {
  const result = outlook(readings(logged([0, 50], [10, 10], [11, 100], [31, 80])));
  assert.equal(result.since.toDateString(), day(11).toDateString());
  assert.equal(result.used, 20);
  assert.equal(result.empty.toDateString(), day(111).toDateString());
});

test("Batterieverlauf: Datum nur so genau, wie die Schaetzung ist", () => {
  assert.equal(roughDate(new Date(2027, 2, 10), day(0)), "Anfang März 2027");
  assert.equal(roughDate(new Date(2027, 2, 11), day(0)), "Mitte März 2027");
  assert.equal(roughDate(new Date(2027, 3, 30), day(0)), "Ende April 2027");
  assert.equal(roughDate(new Date(2027, 11, 24), day(0)), "Dezember 2027");
});

test("Batterieverlauf: Zeitachse aus ganzen Tagen, hoechstens so viele Striche wie gewuenscht", () => {
  const one = dayTicks(day(0), day(0), 4);
  assert.deepEqual(one, [new Date(2027, 2, 1), new Date(2027, 2, 2)]);
  /* ueber die Zeitumstellung am 28. Maerz bleibt es Mitternacht */
  for (const length of [1, 6, 40, 300, 2000]) {
    const ticks = dayTicks(day(0), day(length), 4);
    assert.ok(ticks.length >= 2 && ticks.length <= 5, `${length} Tage: ${ticks.length} Striche`);
    assert.ok(ticks.every((t) => t.getHours() === 0));
    assert.ok(ticks[0] <= day(0) && ticks.at(-1) >= day(length));
  }
});

/* Virtueller Knopf der Landingpage, mit eigener Uhr: run bekommt (gestures, tick) und liefert nach 2 s die Gesten */
function gesturesIn(run) {
  const real = { setTimeout, clearTimeout };
  let now = 0;
  let timers = [];
  globalThis.setTimeout = (call, ms) => {
    timers.push({ call, at: now + ms });
    return timers.at(-1);
  };
  globalThis.clearTimeout = (timer) => { timers = timers.filter((t) => t !== timer); };
  const tick = (ms) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      now = next.at;
      clearTimeout(next);
      next.call();
    }
    now = end;
  };
  try {
    const seen = [];
    run(new Gestures((g) => seen.push(g)), tick);
    tick(2000);
    return seen;
  } finally {
    Object.assign(globalThis, real);
  }
}

/* steps: [Pause davor, Druckdauer] in ms */
const press = (...steps) => gesturesIn((gestures, tick) => {
  for (const [before, held] of steps) {
    tick(before);
    gestures.down();
    tick(held);
    gestures.up();
  }
});

test("Virtueller Knopf: zaehlt Klicks wie die Firmware", () => {
  assert.deepEqual(press([0, 80]), [1]);
  assert.deepEqual(press([0, 80], [150, 80]), [2]);
  assert.deepEqual(press([0, 80], [349, 80], [349, 80]), [3]);
  assert.deepEqual(press([0, 80], [351, 80]), [1, 1], "zu langsam, also zwei einzelne");
  assert.deepEqual(press(...Array(5).fill([100, 80])), [5]);
});

test("Virtueller Knopf: lang halten gilt ab 0,8 s, nach einem Klick verfaellt alles", () => {
  assert.deepEqual(press([0, 799]), [1]);
  assert.deepEqual(press([0, 900]), ["long"]);
  assert.deepEqual(press([0, 80], [100, 900]), []);
  assert.deepEqual(press([0, 900], [100, 80]), ["long", 1]);
});

test("Virtueller Knopf: abgebrochener Druck zaehlt nicht", () => {
  assert.deepEqual(gesturesIn((gestures) => {
    gestures.down();
    gestures.cancel();
    gestures.up();
  }), []);
});

/* --- Hilfe --- */

test("Hilfe: jede Antwort fuehrt weiter, alles ist erreichbar, und nach hoechstens 5 Fragen kommt eine Loesung", () => {
  const seen = new Set();
  const walk = (name, path) => {
    assert.ok(STEPS[name], `"${name}" fehlt, verlinkt von ${path.at(-1)}`);
    assert.ok(!path.includes(name), `im Kreis: ${[...path, name].join(" > ")}`);
    assert.ok(path.length <= 5, `zu lang: ${[...path, name].join(" > ")}`);
    seen.add(name);
    const { title, answers, todo } = STEPS[name];
    assert.ok(title && Boolean(answers) !== Boolean(todo), `"${name}" ist weder Frage noch Loesung`);
    if (answers) assert.ok(answers.length >= 2);
    for (const [text, next] of answers ?? []) {
      assert.ok(text);
      walk(next, [...path, name]);
    }
  };
  walk("start", []);
  walk("rest", []);
  assert.deepEqual(Object.keys(STEPS).filter((name) => !seen.has(name)), []);
});

/* --- Zwei Sprachen --- */

const site = new URL("../../web/", import.meta.url);
const page = (path) => readFile(new URL(path, site), "utf8");
const PAGES = [["index.html", "en/index.html"], ["einstellungen/index.html", "en/settings/index.html"], ["hilfe/index.html", "en/help/index.html"]];

test("Englische Seiten: gleicher Aufbau wie die deutschen, kein deutscher Text, alle Links gueltig", async () => {
  /* Elemente mit allem ausser Texten und Adressen */
  const structure = (html) => [...html.matchAll(/<(\/?[a-z][\w-]*)([^>]*)>/gi)].map(([, tag, attributes]) =>
    tag + attributes.replace(/\s(?:href|src|content|lang|hreflang|aria-label)="[^"]*"/g, ""));
  for (const [de, en] of PAGES) {
    const [german, english] = [await page(de), await page(en)];
    assert.match(german, /<html lang="de">/);
    assert.match(english, /<html lang="en">/);
    assert.deepEqual(structure(english), structure(german), en);
    const text = english.replace(/<[^>]+>/g, " ").replace("Deutsch", "");
    assert.doesNotMatch(text, /[äöüßÄÖÜ„]|\b(der|die|das|und|nicht|Knopf)\b/, en);
    for (const [path, html] of [[de, german], [en, english]]) {
      for (const [, link] of html.matchAll(/(?:href|src)="(?!https?:|#)([^"#]+)/g)) {
        const target = new URL(link, new URL(path, site));
        await readFile(target.href.endsWith("/") ? new URL("index.html", target) : target);
      }
    }
  }
});

test("Englische Texte im Code", () => {
  execFileSync(process.execPath, [fileURLToPath(new URL("english.mjs", import.meta.url))], { stdio: "pipe" });
});

/* --- Offline und als App --- */

const allFiles = async () => (await readdir(site, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())
  .map((f) => path.relative(fileURLToPath(site), path.join(f.parentPath ?? f.path, f.name)).replaceAll("\\", "/"));

test("Offline: der Speicher kennt jede Datei der Webseite", async () => {
  const files = (await allFiles()).filter((f) => f !== "sw.js" && !f.endsWith(".bin")).map((f) => f.replace(/index\.html$/, "")).sort();
  assert.deepEqual([...worker(await page("sw.js")).FILES].sort(), files);
});

test("Offline: online immer frisch, ohne Netz aus dem Speicher, neueste Firmware inklusive", async () => {
  const online = { on: true };
  const sw = worker(await page("sw.js"), async (request) => {
    if (!online.on) throw new TypeError("Failed to fetch");
    const url = typeof request === "string" ? request : request.url;
    if (url.endsWith("versions.json")) return new Response('[{"version":"0.9.0"},{"version":"0.10.0"},{"version":"0.2.0"}]');
    return new Response(`frisch ${url}`);
  });
  await sw.send("install");
  const stored = [...sw.store.values()].flatMap((cache) => [...cache.keys()]);
  assert.deepEqual(stored.filter((url) => url.endsWith(".bin")), ["https://site.test/einstellungen/firmware/pockettap-0.10.0.bin"]);

  sw.store.set("alt", new Map());
  await sw.send("activate");
  assert.equal(sw.store.size, 1, "alte Fassung geloescht");

  const text = async (address, options) => (await sw.send("fetch", new Request(`https://site.test/${address}`, options))).text();
  sw.store.values().next().value.set("https://site.test/landing.js", new Response("alt"));
  assert.match(await text("landing.js"), /^frisch/);
  online.on = false;
  assert.match(await text("landing.js"), /^frisch/, "beim letzten Laden erneuert");
  assert.match(await text("einstellungen/?a=1"), /einstellungen/);
  await assert.rejects(text("gibtsnicht"), /Failed to fetch/);
  assert.equal(await sw.send("fetch", new Request("https://anderswo.test/")), undefined, "fremde Seiten gehen ihn nichts an");
  assert.equal(await sw.send("fetch", new Request("https://site.test/", { method: "POST" })), undefined);
});

/* Fuehrt sw.js in einer nachgebauten Umgebung aus */
function worker(source, fetch) {
  const store = new Map();
  const handlers = {};
  const key = (request) => new URL(typeof request === "string" ? request : request.url, "https://site.test/").href;
  const wrap = (map) => ({
    put: async (request, response) => { map.set(key(request), response); },
    match: async (request, options) => {
      const plain = (url) => (options?.ignoreSearch ? url.split("?")[0] : url);
      const hit = [...map].find(([url]) => plain(url) === plain(key(request)));
      return hit?.[1].clone();
    },
  });
  const caches = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      return wrap(store.get(name));
    },
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
  };
  const self = {
    registration: { scope: "https://site.test/" }, location: new URL("https://site.test/sw.js"),
    skipWaiting: async () => {}, clients: { claim: async () => {} },
    addEventListener: (type, call) => { handlers[type] = call; },
  };
  const FILES = new Function("self", "caches", "fetch", `${source}\nreturn FILES;`)(self, caches, fetch);
  const send = async (type, request) => {
    let result;
    handlers[type]({ request, waitUntil: (p) => { result = p; }, respondWith: (p) => { result = p; } });
    return result;
  };
  return { FILES, store, send };
}

test("Als App: beide Beschreibungen sind gueltig und die Symbole haben die angegebene Groesse", async () => {
  for (const file of ["app.webmanifest", "en/app.webmanifest"]) {
    const manifest = JSON.parse(await page(file));
    const at = (link) => new URL(link, new URL(file, site));
    await readFile(new URL("index.html", at(manifest.start_url)));
    assert.equal(at(manifest.scope).href, site.href);
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.some((i) => i.purpose === "maskable"));
    for (const { src, sizes } of manifest.icons) {
      const png = await readFile(at(src));
      assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
    }
  }
});
