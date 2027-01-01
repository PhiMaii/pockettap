/* Aufruf: node --test tests/web/test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Button } from "../../web/button.js";
import { cborDecode, cborEncode, compareVersions, decodePrefs, DEFAULT_PREFS, encodePrefs, parseImage }
  from "../../web/protocol.js";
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
  const changed = { actions: [4, 5, 0, 6], clickGap: 600, led: false };
  assert.equal(hex(encodePrefs(changed)), "0104050006580200");
  assert.deepEqual(decodePrefs(bytes("0104050006580200")), changed);
  assert.throws(() => decodePrefs(bytes("0204050006580200")), /neuer/);
  assert.throws(() => encodePrefs({ ...changed, actions: [0, 0, 0, 0] }), /Aktion/);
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
  await button.savePrefs({ actions: [1, 2, 3, 6], clickGap: 450, led: false });
  assert.equal(hex(fake.prefs), "0101020306c20100");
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
