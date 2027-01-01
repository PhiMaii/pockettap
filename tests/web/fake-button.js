/* Nachgebauter Knopf im Wartungsmodus mit der Web-Bluetooth-Schnittstelle, fuer Tests ohne Geraet. */
import { cborDecode, cborEncode, parseImage, UUID } from "../../web/einstellungen/protocol.js";

const error = (name, text) => Object.assign(new Error(text), { name });
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

class Characteristic extends EventTarget {
  constructor(button, uuid) {
    super();
    Object.assign(this, { button, uuid });
  }
  async readValue() {
    return view(Uint8Array.from(this.button.read(this.uuid)));
  }
  async writeValueWithResponse(data) {
    this.button.write(this.uuid, new Uint8Array(data));
  }
  /* Fertig, sobald das Paket gesendet ist. Die Antwort kommt spaeter als Benachrichtigung. */
  async writeValueWithoutResponse(data) {
    const packet = Uint8Array.from(data);
    this.button.checkPacket(packet);
    this.button.smp(this, packet);
  }
  async startNotifications() {
    return this;
  }
}

export class FakeButton {
  constructor(options = {}) {
    Object.assign(this, {
      version: "0.2.0+0", battery: 55, mtu: 247, hasPrefs: true, confirmed: true, delay: 0,
      prefs: [1, 1, 2, 3, 0, 0x5e, 1, 1], runningHash: new Uint8Array(32).fill(7),
      upload: null, pending: false, rebooted: false, corrupt: false, dropAt: Infinity,
      lossDelay: 5, /* ms, bis der Browser den Neustart bemerkt. In echt mehrere Sekunden */
      log: [],
    }, options);
    this.characteristics = new Map();
    this.device = Object.assign(new EventTarget(), { name: "PocketTap Wartung" });
    this.device.gatt = {
      connected: false,
      connect: async () => {
        this.device.gatt.connected = true;
        return { getPrimaryService: async (uuid) => this.service(uuid) };
      },
      disconnect: () => this.drop(),
    };
  }

  /* Ersatz fuer navigator.bluetooth */
  get bluetooth() {
    return { requestDevice: async () => this.device };
  }

  drop() {
    if (this.device.gatt.connected) {
      this.device.gatt.connected = false;
      this.device.dispatchEvent(new Event("gattserverdisconnected"));
    }
  }

  service(uuid) {
    if (uuid === UUID.prefsService && !this.hasPrefs) {
      throw error("NotFoundError", "No Services matching UUID found in Device.");
    }
    return {
      getCharacteristic: async (c) => {
        if (!this.characteristics.has(c)) this.characteristics.set(c, new Characteristic(this, c));
        return this.characteristics.get(c);
      },
    };
  }

  read(uuid) {
    if (uuid === UUID.version) return new TextEncoder().encode(this.version);
    if (uuid === UUID.battery) return [this.battery];
    if (uuid === UUID.prefs) return this.prefs;
    throw error("NotSupportedError", "nicht lesbar");
  }

  write(uuid, data) {
    if (uuid !== UUID.prefs || data.length !== 8 || data[0] !== 1) {
      throw error("NotSupportedError", "GATT operation failed for unknown reason.");
    }
    this.prefs = [...data];
    this.log.push("prefs");
  }

  images() {
    const list = [{ slot: 0, version: this.version.split("+")[0], hash: this.runningHash,
      active: true, confirmed: this.confirmed }];
    if (this.image) {
      list.push({ slot: 1, version: this.image.version, hash: this.image.hash, pending: this.pending });
    }
    return { images: list };
  }

  checkPacket(packet) {
    if (!this.device.gatt.connected) throw error("NetworkError", "GATT Server is disconnected.");
    if (packet.length > this.mtu - 3) throw error("NetworkError", "GATT operation failed: too long");
  }

  async smp(characteristic, packet) {
    const head = view(packet);
    const [op, length, group, seq, command] = [packet[0], head.getUint16(2), head.getUint16(4), packet[6], packet[7]];
    if (length !== packet.length - 8) throw new Error("SMP-Laenge passt nicht");
    const body = cborDecode(packet.slice(8));
    const answer = await this.handle(op, group, command, body);
    if (answer === undefined) return;
    const payload = cborEncode(answer);
    const reply = new Uint8Array(8 + payload.length);
    reply.set([op + 1, 0, payload.length >> 8, payload.length & 255, group >> 8, group & 255, seq, command]);
    reply.set(payload, 8);
    await new Promise((resolve) => setTimeout(resolve, this.delay));
    /* Wie beim echten Knopf kann eine Antwort in mehreren Stuecken kommen */
    for (let i = 0; i < reply.length; i += this.mtu - 3) {
      characteristic.value = view(reply.slice(i, i + this.mtu - 3));
      characteristic.dispatchEvent(new Event("characteristicvaluechanged"));
    }
  }

  async handle(op, group, command, body) {
    if (group === 0 && command === 5 && op === 2) {
      this.rebooted = true;
      this.log.push("reset");
      setTimeout(() => this.drop(), this.lossDelay);
      return {};
    }
    if (group === 1 && command === 0 && op === 0) return this.images();
    if (group === 1 && command === 0 && op === 2) {
      if (!this.confirmed || body.confirm) return { rc: 11 };
      this.pending = true;
      this.log.push("test");
      return this.images();
    }
    if (group === 1 && command === 1 && op === 2) {
      if (body.off === 0) this.upload = { data: new Uint8Array(body.len), off: 0 };
      if (body.off !== this.upload.off) return { rc: 0, off: this.upload.off };
      if (body.data.length % 4 && body.off + body.data.length !== this.upload.data.length) return { rc: 3 };
      this.upload.data.set(body.data, body.off);
      this.upload.off += body.data.length;
      if (this.upload.off >= this.dropAt) {
        this.drop();
        return undefined;
      }
      if (this.upload.off === this.upload.data.length) {
        this.image = await parseImage(this.upload.data);
        if (this.corrupt) this.image.hash = new Uint8Array(32);
      }
      return { rc: 0, off: this.upload.off };
    }
    return { rc: 8 };
  }
}

/* Datei im MCUboot-Format mit gueltiger Pruefsumme, aber ohne echte Signatur. */
export async function makeImage(version = [0, 3, 0], size = 5001) {
  const body = new Uint8Array(0x200 + size).map((_, i) => (i * 31) & 255);
  body.fill(0, 0, 0x200);
  const head = view(body);
  head.setUint32(0, 0x96f3b83d, true);
  head.setUint16(8, 0x200, true);
  head.setUint32(12, size, true);
  head.setUint8(20, version[0]);
  head.setUint8(21, version[1]);
  head.setUint16(22, version[2], true);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  return Uint8Array.from([...body, 0x07, 0x69, 40, 0, 0x10, 0, 0x20, 0, ...hash]);
}
