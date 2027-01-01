"""Upload-Skript gegen einen nachgebildeten Knopf. Aufruf: .venv/Scripts/python test_ptap.py DATEI"""
import asyncio
import struct
import sys
import unittest

import cbor2

import ptap

DATA = open(sys.argv.pop(), "rb").read()


class FakeButton:
    """Antwortet wie MCUmgr: CBOR mit offener Laenge, Antworten in Stuecken zu 100 Byte."""

    def __init__(self, mtu=247, corrupt=False, short=0, reject=None):
        self.mtu_size, self.corrupt, self.short, self.reject = mtu, corrupt, short, reject
        self.slot1, self.total, self.pending, self.reset, self.confirm = bytearray(), 0, False, 0, None

    async def start_notify(self, _, callback):
        self.callback = callback

    async def write_gatt_char(self, _, packet, response):
        assert not response and len(packet) <= self.mtu_size - 3
        op, _, length, group, seq, command = struct.unpack_from(">BBHHBB", packet)
        assert length == len(packet) - 8
        body = self.handle(op, group, command, cbor2.loads(packet[8:]))
        raw = cbor2.dumps(body)
        raw = b"\xbf" + raw[1:] + b"\xff"
        reply = struct.pack(">BBHHBB", op + 1, 0, len(raw), group, seq, command) + raw
        for i in range(0, len(reply), 100):
            self.callback(None, bytearray(reply[i:i + 100]))

    def handle(self, op, group, command, body):
        if self.reject == (op, group, command):
            return {"rc": 11}
        if (group, command) == (1, 1):
            if body["off"] == 0:
                self.slot1, self.total = bytearray(), body["len"]
            assert body["off"] == len(self.slot1)
            data = body["data"]
            if self.short and len(self.slot1) == 0:
                data = data[:self.short]
            self.slot1 += data
            return {"off": len(self.slot1)}
        if (group, command) == (0, 5):
            self.reset += 1
            return {}
        if op == 2:
            self.confirm, self.pending = body["confirm"], True
        images = [{"slot": 0, "version": "0.1.0", "hash": b"a" * 32, "active": True, "confirmed": True}]
        if len(self.slot1) == self.total and self.total:
            digest = b"x" * 32 if self.corrupt else ptap.Image(bytes(self.slot1)).hash
            images.append({"slot": 1, "version": "0.1.1", "hash": digest, "pending": self.pending,
                           "permanent": False})
        return {"images": images}


def do_update(button):
    async def go():
        smp = ptap.Smp(button)
        await smp.start()
        await ptap.update(smp, ptap.Image(DATA))
    asyncio.run(go())


class Tests(unittest.TestCase):
    def test_upload_arrives_unchanged_and_only_as_test(self):
        for mtu in (247, 185, 100, 517):
            b = FakeButton(mtu)
            do_update(b)
            self.assertEqual(bytes(b.slot1), DATA)
            self.assertIs(b.confirm, False)
            self.assertEqual(b.reset, 0)

    def test_follows_position_of_button(self):
        b = FakeButton(short=64)
        do_update(b)
        self.assertEqual(bytes(b.slot1), DATA)

    def test_wrong_hash_is_not_activated(self):
        b = FakeButton(corrupt=True)
        with self.assertRaises(ptap.UpdateError):
            do_update(b)
        self.assertFalse(b.pending)

    def test_rejection_is_reported(self):
        with self.assertRaisesRegex(ptap.UpdateError, "Fehler 11"):
            do_update(FakeButton(reject=(2, 1, 0)))

    def test_bad_files_are_refused(self):
        flipped = bytearray(DATA)
        flipped[5000] ^= 1
        for bad in (b"", b"PK\x03\x04" * 100, DATA[:1000], bytes(flipped), DATA + b"\0" * 0x36000):
            with self.assertRaises(ptap.UpdateError):
                ptap.Image(bad)


unittest.main()
