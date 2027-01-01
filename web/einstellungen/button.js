/* Verbindung zum Knopf im Wartungsmodus: lesen, Einstellungen speichern, Firmware hochladen. */
import { t } from "../lang.js";
import { cborDecode, cborEncode, decodePrefs, encodePrefs, NAME, sameBytes, UUID } from "./protocol.js";

const READ = 0;
const WRITE = 2;
const OS = 0;
const IMAGE = 1;
const LOST = t("Die Verbindung zum Knopf ist abgerissen.", "The connection to the button was lost.");

/*
 * Wie viel in ein Funkpaket passt, verraet Web Bluetooth nicht. Also gross anfangen und beim
 * ersten Paket kleiner werden, falls es nicht durchgeht. 182 schafft ein iPhone.
 */
const PACKET_SIZES = [244, 182, 100];

const bytes = (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();

export class Button extends EventTarget {
  /* Meldet "disconnect", wenn die Verbindung endet. */
  static async connect(bluetooth) {
    const device = await bluetooth.requestDevice({
      filters: [{ name: NAME }, { services: [UUID.smpService] }],
      optionalServices: [UUID.prefsService, UUID.smpService, UUID.batteryService, UUID.infoService],
    });
    const button = new Button();
    try {
      await button.#open(device);
    } catch (e) {
      device.gatt.disconnect();
      throw e;
    }
    return button;
  }

  #device;
  #prefs;
  #smp;
  #sequence = 0;
  #received = new Uint8Array(0);
  #waiting = null; /* Anfrage, deren Antwort noch fehlt */

  get connected() {
    return this.#device.gatt.connected;
  }

  disconnect() {
    this.#device.gatt.disconnect();
  }

  async #open(device) {
    this.#device = device;
    device.addEventListener("gattserverdisconnected", () => {
      this.#waiting?.reject(new Error(LOST));
      this.dispatchEvent(new Event("disconnect"));
    }, { once: true });

    const server = await device.gatt.connect();
    const characteristic = async (service, uuid) =>
      (await server.getPrimaryService(service)).getCharacteristic(uuid);

    const version = await (await characteristic(UUID.infoService, UUID.version)).readValue();
    this.version = new TextDecoder().decode(version).split("+")[0];
    this.battery = (await (await characteristic(UUID.batteryService, UUID.battery)).readValue()).getUint8(0);

    this.prefs = null; /* Firmware vor 0.2.0 kennt keine Einstellungen */
    try {
      this.#prefs = await characteristic(UUID.prefsService, UUID.prefs);
    } catch (e) {
      if (e.name !== "NotFoundError") throw e;
    }
    if (this.#prefs) this.prefs = decodePrefs(bytes(await this.#prefs.readValue()));

    this.#smp = await characteristic(UUID.smpService, UUID.smp);
    this.#smp.addEventListener("characteristicvaluechanged", (e) => this.#receive(bytes(e.target.value)));
    await this.#smp.startNotifications();
    this.confirmed = (await this.#running()).confirmed === true;
  }

  async savePrefs(prefs) {
    const wanted = encodePrefs(prefs);
    await this.#prefs.writeValueWithResponse(wanted);
    const stored = bytes(await this.#prefs.readValue());
    if (!sameBytes(stored, wanted)) throw new Error(t("Der Knopf hat die Einstellungen nicht übernommen.", "The button did not accept the settings."));
    this.prefs = decodePrefs(stored);
  }

  /* Startet den Knopf neu, danach ist er wieder Fernbedienung. */
  async restart() {
    if (!this.connected) throw new Error(LOST);
    try {
      await this.#request(WRITE, OS, 5, {});
    } catch (e) {
      /* Oft ist er schon weg, bevor seine Antwort ankommt. Genau das sollte er ja. */
      if (this.connected) throw e;
    }
  }

  /*
   * Laedt ein Image hoch und startet den Knopf neu. Es ist nur als "test" markiert: erst ein
   * Musikdruck macht es endgueltig, sonst kommt beim naechsten Neustart die alte Version zurueck.
   */
  async update(image, progress) {
    const running = await this.#running();
    if (!running.confirmed) {
      throw new Error(t("Die laufende Firmware ist noch nicht bestätigt. Drücke zuerst bei laufender Musik 1×.",
        "The running firmware is not confirmed yet. First press once while music is playing."));
    }
    if (sameBytes(running.hash, image.hash)) throw new Error(t("Genau diese Firmware läuft schon auf dem Knopf.",
      "The button is already running exactly this firmware."));

    await this.#upload(image.data, progress);

    const stored = (await this.#images()).find((i) => i.slot === 1);
    if (!stored || !sameBytes(stored.hash, image.hash)) {
      throw new Error(t("Das Image im Knopf stimmt nicht mit der Datei überein. Bitte noch einmal hochladen.",
        "The image in the button doesn’t match the file. Please upload it again."));
    }
    await this.#request(WRITE, IMAGE, 0, { hash: image.hash, confirm: false });
    const marked = (await this.#images()).find((i) => i.slot === 1);
    if (!marked?.pending || marked.permanent) throw new Error(t("Der Knopf hat das Update nicht vorgemerkt.",
      "The button did not schedule the update."));
    await this.restart();
  }

  async #images() {
    return (await this.#request(READ, IMAGE, 0, {})).images;
  }

  async #running() {
    return (await this.#images()).find((i) => i.active) ?? {};
  }

  async #upload(data, progress) {
    /* Platz fuer den Kopf (8) und die CBOR-Huelle (hoechstens 40), ganze Worte fuer den Flash */
    const send = (off, packet, timeout) => this.#request(WRITE, IMAGE, 1, {
      off,
      data: data.subarray(off, off + ((packet - 48) & ~3)),
      len: off === 0 ? data.length : undefined,
    }, timeout);

    let packet;
    let off = 0;
    for (const size of PACKET_SIZES) {
      try {
        ({ off } = await send(0, size, 8000));
        packet = size;
        break;
      } catch (e) {
        if (!this.connected || e.refused || size === PACKET_SIZES.at(-1)) throw e;
      }
    }
    progress(off, data.length);
    while (off < data.length) {
      const next = (await send(off, packet, 30000)).off;
      if (!(next > off && next <= data.length)) throw new Error(t("Der Knopf meldet eine unerwartete Position.",
        "The button reported an unexpected position."));
      off = next;
      progress(off, data.length);
    }
  }

  /* --- SMP: ein Kopf von 8 Bytes, dahinter CBOR. Immer nur eine Anfrage zur Zeit. --- */

  async #request(op, group, command, body, timeout = 30000) {
    if (!this.connected) throw new Error(LOST);
    const sequence = (this.#sequence = (this.#sequence + 1) & 255);
    const payload = cborEncode(body);
    const packet = Uint8Array.of(op, 0, payload.length >> 8, payload.length & 255, group >> 8, group & 255,
      sequence, command, ...payload);

    let timer;
    const reply = new Promise((resolve, reject) => {
      this.#waiting = { sequence, resolve, reject };
      timer = setTimeout(() => reject(new Error(t("Der Knopf antwortet nicht.", "The button is not responding."))), timeout);
    });
    reply.catch(() => {}); /* scheitert schon das Senden, wartet niemand mehr darauf */
    try {
      await this.#smp.writeValueWithoutResponse(packet);
      const answer = await reply;
      if (answer.rc) {
        throw Object.assign(new Error(t(`Der Knopf lehnt ab (Fehler ${answer.rc}).`,
          `The button refused (error ${answer.rc}).`)), { refused: true });
      }
      return answer;
    } finally {
      clearTimeout(timer);
      this.#waiting = null;
    }
  }

  #receive(part) {
    const all = (this.#received = Uint8Array.of(...this.#received, ...part));
    if (all.length < 8 || all.length < 8 + all[2] * 256 + all[3]) return;
    this.#received = new Uint8Array(0);
    /* Verspaetete Antwort auf eine schon aufgegebene Anfrage: wegwerfen */
    if (all[6] !== this.#waiting?.sequence) return;
    try {
      this.#waiting.resolve(cborDecode(all.subarray(8)));
    } catch (e) {
      this.#waiting.reject(e);
    }
  }
}

