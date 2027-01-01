/* Laeuft als eigener Prozess (siehe test.mjs), weil die Sprache beim Laden der Module feststeht. */
import assert from "node:assert/strict";

globalThis.document = { documentElement: { lang: "en" } };
const { outlook, readings, roughDate } = await import("../../web/einstellungen/battery.js");
const { Button } = await import("../../web/einstellungen/button.js");
const { ACTIONS, parseImage } = await import("../../web/einstellungen/protocol.js");
const { loadReleases } = await import("../../web/einstellungen/releases.js");
const { Log } = await import("../../web/einstellungen/log.js");
const { STEPS } = await import("../../web/hilfe/steps.js");
const { FakeButton } = await import("./fake-button.js");

const german = /[äöüßÄÖÜ„]|\b(der|die|das|nicht|Knopf|und|ist)\b/;

assert.ok(!german.test(ACTIONS.join()), "Aktionen");
await assert.rejects(parseImage(new Uint8Array(100)), /not a PocketTap/);
const button = await Button.connect(new FakeButton().bluetooth);
await assert.rejects(async () => button.savePrefs({ actions: [0, 0, 0, 0], clickGap: 350, led: true, sleep: 0 }), /at least one/i);
await assert.rejects(loadReleases(async () => ({ ok: false })), /list of versions/);

/* Ein Protokoll aus beiden Sprachen: der Batterieverlauf geht weiter */
const day = (n) => new Date(2027, 2, 1 + n, 12);
const list = readings([{ time: day(20), event: "Connected", details: "Firmware 0.4.0, battery 70%" },
  { time: day(0), event: "Verbunden", details: "Firmware 0.2.0, Batterie 90 %" }]);
assert.deepEqual(list.map((r) => r.percent), [90, 70]);
assert.ok(outlook(list).empty);
assert.equal(roughDate(new Date(2027, 2, 11), day(0)), "mid March 2027");
assert.equal(roughDate(new Date(2027, 3, 30), day(0)), "late April 2027");

const log = new Log({ getItem: () => null, setItem() {} });
log.add("Update", "a,b", new Date(2027, 0, 2, 9, 5, 7));
assert.equal(log.toCsv(), '\ufeffTime,Event,Details\r\n2027-01-02 09:05:07,Update,"a,b"\r\n');

for (const [name, step] of Object.entries(STEPS)) assert.ok(!german.test(JSON.stringify(step)), `Hilfe "${name}" ist nicht uebersetzt`);
