#!/usr/bin/env python3
"""PocketTap per Bluetooth ansehen und aktualisieren. Der Knopf muss im Wartungsmodus sein (5x).

  ptap.py status [--hold SEKUNDEN]   nur lesen: Version, Batterie, Images
  ptap.py update DATEI               hochladen, als "test" markieren, neu starten

Ein neues Image gilt erst nach einem Tastendruck, der beim Handy ankommt. Sonst kommt beim naechsten
Neustart die alte Version zurueck.
"""
import argparse
import asyncio
import hashlib
import struct
import sys
import time

import cbor2

NAME = "PocketTap Wartung"
SMP_SERVICE = "8d53dc1d-1db7-4cd3-868b-8a527460aa84"
SMP_CHAR = "da2e7828-fbce-4e01-ae9e-261174997c48"
FW_REVISION = "00002a26-0000-1000-8000-00805f9b34fb"
BATTERY = "00002a19-0000-1000-8000-00805f9b34fb"

READ, WRITE = 0, 2
OS, IMAGE = 0, 1
SLOT_SIZE = 0x36000


class UpdateError(Exception):
    pass


class Image:
    """Signierte MCUboot-Datei. Die Signatur selbst prueft MCUboot im Knopf."""

    def __init__(self, data):
        if len(data) < 32 or struct.unpack_from("<I", data)[0] != 0x96F3B83D:
            raise UpdateError("Das ist keine PocketTap-Update-Datei.")
        header, protected, size = struct.unpack_from("<HHI", data, 8)
        end = header + size + protected
        if len(data) < end + 4 or len(data) > SLOT_SIZE:
            raise UpdateError("Die Update-Datei ist unvollstaendig oder zu gross.")
        self.data = data
        self.version = "%d.%d.%d" % struct.unpack_from("<BBH", data, 20)
        self.hash = hashlib.sha256(data[:end]).digest()
        if b"\x10\x00\x20\x00" + self.hash not in data[end:]:
            raise UpdateError("Die Update-Datei ist beschaedigt (Pruefsumme).")


class Smp:
    """Fragen und Antworten im SMP-Protokoll ueber eine bestehende Verbindung."""

    def __init__(self, client):
        self.client = client
        self.seq = 0
        self.buffer = bytearray()
        self.replies = asyncio.Queue()

    async def start(self):
        await self.client.start_notify(SMP_CHAR, self._received)

    def _received(self, _, data):
        self.buffer += data
        if len(self.buffer) >= 8:
            length = 8 + struct.unpack_from(">H", self.buffer, 2)[0]
            if len(self.buffer) >= length:
                self.replies.put_nowait(bytes(self.buffer[:length]))
                del self.buffer[:length]

    async def request(self, op, group, command, body, timeout=30):
        self.seq = (self.seq + 1) & 0xFF
        payload = cbor2.dumps(body)
        packet = struct.pack(">BBHHBB", op, 0, len(payload), group, self.seq, command) + payload
        await self.client.write_gatt_char(SMP_CHAR, packet, response=False)
        while True:
            reply = await asyncio.wait_for(self.replies.get(), timeout)
            if reply[6] == self.seq:
                break
        answer = cbor2.loads(reply[8:])
        if answer.get("rc", 0) != 0:
            raise UpdateError(f"Der Knopf lehnt ab (Gruppe {group}, Befehl {command}, "
                              f"Fehler {answer['rc']}).")
        return answer

    async def images(self):
        return (await self.request(READ, IMAGE, 0, {}))["images"]

    async def upload(self, image, progress=lambda done, total: None):
        # Platz fuer Kopf (8) und Schluessel/Laengen der CBOR-Huelle, ganze Worte fuer den Flash
        chunk = min(self.client.mtu_size - 3, 244) - 8 - 40
        chunk -= chunk % 4
        if chunk < 16:
            raise UpdateError(f"Verbindung erlaubt zu kleine Pakete (MTU {self.client.mtu_size}).")
        total, off = len(image.data), 0
        while off < total:
            body = {"off": off, "data": image.data[off:off + chunk]}
            if off == 0:
                body["len"] = total
            new = (await self.request(WRITE, IMAGE, 1, body))["off"]
            if not off < new <= off + len(body["data"]):
                raise UpdateError(f"Unerwartete Position vom Knopf: {new} nach {off}.")
            off = new
            progress(off, total)


async def update(smp, image, progress=lambda done, total: None):
    """Hochladen, im Knopf nachpruefen, als "test" markieren. Startet noch nicht neu."""
    await smp.upload(image, progress)
    slot1 = [i for i in await smp.images() if i["slot"] == 1]
    if not slot1 or bytes(slot1[0]["hash"]) != image.hash:
        raise UpdateError("Das Image im Knopf stimmt nicht mit der Datei ueberein.")
    await smp.request(WRITE, IMAGE, 0, {"hash": image.hash, "confirm": False})
    slot1 = [i for i in await smp.images() if i["slot"] == 1][0]
    if not slot1.get("pending") or slot1.get("permanent"):
        raise UpdateError("Das Image ist nicht als test markiert.")


async def show(client, smp):
    version = bytes(await client.read_gatt_char(FW_REVISION)).decode()
    battery = (await client.read_gatt_char(BATTERY))[0]
    print(f"Firmware {version}, Batterie {battery} %, MTU {client.mtu_size}")
    for i in await smp.images():
        flags = [f for f in ("active", "confirmed", "pending", "permanent") if i.get(f)]
        print(f"  Slot {i['slot']}: {i['version']} {bytes(i['hash']).hex()[:16]} {' '.join(flags)}")


async def run(args):
    from bleak import BleakClient, BleakScanner

    image = None
    if args.command == "update":
        with open(args.file, "rb") as f:
            image = Image(f.read())
        print(f"Datei: Version {image.version}, {len(image.data)} Bytes, {image.hash.hex()[:16]}")
    print(f"Suche '{NAME}' ...", flush=True)
    device = await BleakScanner.find_device_by_filter(
        lambda d, ad: ad.local_name == NAME or SMP_SERVICE in ad.service_uuids, timeout=args.wait)
    if device is None:
        raise UpdateError("Knopf nicht gefunden. Ist er im Wartungsmodus (5x druecken)?")
    async with BleakClient(device) as client:
        smp = Smp(client)
        await smp.start()
        await show(client, smp)
        if image is None:
            start = time.monotonic()
            while time.monotonic() - start < args.hold:
                await asyncio.sleep(10)
                await smp.images()
                print(f"  verbunden seit {time.monotonic() - start:.0f} s", flush=True)
            return
        start = time.monotonic()
        shown = [-1]

        def progress(done, total):
            percent = done * 100 // total
            if percent // 10 != shown[0]:
                shown[0] = percent // 10
                print(f"  {percent:3d} %  {time.monotonic() - start:4.0f} s", flush=True)

        await update(smp, image, progress)
        print("Hochgeladen, geprueft und als test markiert.")
        await show(client, smp)
        await smp.request(WRITE, OS, 5, {})
        print("Neustart angestossen.")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("--wait", type=float, default=60, help="Sekunden nach dem Knopf suchen")
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("status").add_argument("--hold", type=float, default=0)
    sub.add_parser("update").add_argument("file")
    try:
        asyncio.run(run(p.parse_args()))
    except (UpdateError, OSError, asyncio.TimeoutError) as e:
        sys.exit(f"FEHLER: {e or type(e).__name__}")


if __name__ == "__main__":
    main()
