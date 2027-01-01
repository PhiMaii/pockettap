#!/usr/bin/env python3
"""Funktests in BabbleSim: echte Firmware gegen ein simuliertes Handy.

Aufruf in WSL ueber scripts/test-bsim.sh. Ohne Argumente laufen alle Szenarien.
"""
import os
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

WS = Path(os.environ.get("POCKETTAP_WS", Path.home() / "pockettap-ws"))
BIN = WS / "tools/bsim/bin"
BUTTON = Path(os.environ.get("SIM_BUTTON", WS / "build/sim_button/zephyr/zephyr.exe"))
PHONE = WS / "build/sim_phone/zephyr/zephyr.exe"
PHONE_LEGACY = WS / "build/sim_phone_legacy/zephyr/zephyr.exe"
WORK = Path(os.environ.get("SIM_RUNS", WS / "build/sim_runs"))
IMAGE_OLD = WS / "build/button/firmware/zephyr/zephyr.signed.bin"
IMAGE_NEW = WS / "build/sim_runs/update.signed.bin"

SLOT0, SLOT1, SLOT_SIZE, STORAGE = 0xC000, 0x42000, 0x36000, 0x78000
MAGIC = bytes.fromhex("77c295f360d2ef7f3552500f2cb67980")


def clicks(at_ms, count, hold=80, pause=120):
    """Flanken fuer count Druecke ab at_ms."""
    out = []
    for i in range(count):
        t = at_ms + i * (hold + pause)
        out += [(t, 1), (t + hold, 0)]
    return out


class Failure(Exception):
    pass


def expect(cond, text):
    if not cond:
        raise Failure(text)


def new_flash(slot0=None, slot1=None, unconfirmed=False):
    flash = bytearray(b"\xff" * 0x80000)
    if slot0:
        flash[SLOT0:SLOT0 + len(slot0)] = slot0
    if slot1:
        flash[SLOT1:SLOT1 + len(slot1)] = slot1
    if unconfirmed:
        mark_unconfirmed(flash)
    return flash


def mark_unconfirmed(flash):
    """Zustand nach einem Tausch durch MCUboot: getauscht, aber noch nicht bestaetigt."""
    end = SLOT0 + SLOT_SIZE
    flash[end - 16:end] = MAGIC
    flash[end - 32] = 0x01  # copy_done
    flash[end - 24] = 0xFF  # image_ok


def image_ok(flash, slot=SLOT0):
    return flash[slot + SLOT_SIZE - 24]


class Sim:
    """Ein Simulationslauf in einem eigenen Ordner."""

    def __init__(self, name):
        self.name = name
        self.dir = WORK / name
        shutil.rmtree(self.dir, ignore_errors=True)
        self.dir.mkdir(parents=True)

    def run(self, seconds, button_flash, presses=(), maintenance=False, test=None, phone_flash=None,
            attenuation=None, phone=PHONE, **args):
        sim_id = f"ptap_{os.getpid()}_{self.name}"
        (self.dir / "button.bin").write_bytes(button_flash)
        edges = "time(microsecond),port,pin,level\n" + "".join(
            f"{int(t * 1000)},0,31,{level}\n" for t, level in sorted(presses))
        (self.dir / "gpio.csv").write_text(edges)

        phy = ["./bs_2G4_phy_v1", f"-s={sim_id}", f"-D={2 if test else 1}",
               f"-sim_length={int(seconds * 1e6)}"]
        if attenuation:
            (self.dir / "path.txt").write_text(
                "".join(f"{int(t * 1000)} {db}\n" for t, db in attenuation))
            (self.dir / "matrix").write_text(
                f'0 1 : "{self.dir}/path.txt"\n1 0 : "{self.dir}/path.txt"\n')
            # Das Standard-Modem "Magic" empfaengt alles, egal wie stark gedaempft wird
            phy += ["-defmodem=BLE_simple", "-channel=multiatt", "-argschannel",
                    f"-file={self.dir}/matrix"]
        button = [str(BUTTON), f"-s={sim_id}", "-d=0", f"-flash={self.dir}/button.bin",
                  f"-gpio_in_file={self.dir}/gpio.csv",
                  f"-gpio_out_file={self.dir}/gpio_out.csv"] + (["-maintenance"] if maintenance else [])
        commands = {"button": button, "phy": phy}
        if test:
            (self.dir / "phone.bin").write_bytes(phone_flash or new_flash())
            commands["phone"] = [str(phone), f"-s={sim_id}", "-d=1", f"-testid={test}",
                                 f"-flash={self.dir}/phone.bin", "-argstest"]
            commands["phone"] += [f"{k}={v}" for k, v in args.items()]

        procs = {}
        for who, cmd in commands.items():
            log = open(self.dir / f"{who}.log", "wb")
            procs[who] = subprocess.Popen(cmd, cwd=BIN, stdout=log, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 180 # eine simulierte Stunde dauert
        try:
            for p in procs.values():
                p.wait(max(1, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            raise Failure("Simulation haengt")
        finally:
            for p in procs.values():
                if p.poll() is None:
                    p.kill()

        self.button_log = (self.dir / "button.log").read_text(errors="replace")
        self.button_flash = bytearray((self.dir / "button.bin").read_bytes())
        for line in self.button_log.splitlines():
            # Eine abgelehnte Kopplung ist in mehreren Szenarien genau das Ziel
            expect(not re.search("ASSERT|FATAL|<err>", line) or "pairing failed" in line,
                   f"Knopf meldet: {line[-120:]}")
        if test:
            self.phone_log = (self.dir / "phone.log").read_text(errors="replace")
            self.phone_flash = bytearray((self.dir / "phone.bin").read_bytes())
            expect("PHONE BESTANDEN" in self.phone_log and procs["phone"].returncode == 0,
                   f"Handy-Test fehlgeschlagen (rc {procs['phone'].returncode}): "
                   + self.phone_log.strip().splitlines()[-1][-150:])
        return self


def led_flashes(sim, start_ms, end_ms):
    """Wie oft ging die LED (P0.30, active low) in diesem Zeitraum an?"""
    rows = [l.split(",") for l in (sim.dir / "gpio_out.csv").read_text().splitlines()[1:]]
    return sum(1 for t, port, pin, level in rows if (int(port), int(pin), int(level)) == (0, 30, 0)
               and start_ms * 1000 <= int(t) < end_ms * 1000)


def reboot(sim):
    m = re.search(r"SIM reboot (\w+) nach (\d+) ms", sim.button_log)
    return (m.group(1), int(m.group(2))) if m else (None, None)


# --- Szenarien. "s" ist der Stand nach dem ersten Koppeln. ---

def pair():
    s = Sim("pair")
    # Der Druck bei 2 s bestaetigt die Kopplung und darf keinen Report ausloesen
    presses = (clicks(2000, 1) + clicks(10000, 1) + clicks(12000, 2) + clicks(14000, 3) + clicks(17000, 1, hold=1500)
               + clicks(20000, 6))
    s.run(30, new_flash(slot0=IMAGE_OLD.read_bytes()), presses, test="pair", until=24000,
          expect="010002000400")
    expect(re.search(r"params interval=(3[6-9]|4[0-8]) latency=29 timeout=600", s.phone_log),
           "Verbindungswerte nicht uebernommen")
    m = re.search(r"handles input=(\d+) input_ccc=(\d+) sc=(\d+) sc_ccc=(\d+)", s.phone_log)
    s.handles = dict(zip(("input", "input_ccc", "sc", "sc_ccc"), m.groups()))
    return s


def returning(name, s, button_flash=None, presses=None, expected="01000400", **kw):
    return Sim(name).run(
        20, button_flash or s.button_flash,
        clicks(5000, 1) + clicks(8000, 3) if presses is None else presses,
        test="return", phone_flash=s.phone_flash, until=12000, expect=expected, **s.handles, **kw)


def battery_change(s):
    """Beide neu gestartet: Kopplung und Notify-Abo sind noch da."""
    r = returning("battery_change", s)
    n = led_flashes(r, 5000, 7500)
    expect(n == 1, f"LED blinkt {n}-mal statt einmal nach einem Druck")
    # Und gleich noch einmal, mit dem dabei entstandenen Stand
    r.handles = s.handles
    returning("battery_change_2", r)


def pending_press(s):
    """Druck ohne Verbindung: nach 2 s nachgeholt, der letzte gewinnt. Auch bei langsamer Werbung."""
    Sim("pending").run(85, s.button_flash, clicks(65000, 2) + clicks(68000, 1), test="return",
                       phone_flash=s.phone_flash, drop_at=3000, rescan_at=70000, until=80000,
                       expect="0100", **s.handles)


def pending_expired(s):
    """Nach ueber 6 s ohne Verbindung wird ein Druck verworfen."""
    Sim("expired").run(40, s.button_flash, clicks(10000, 2), test="return",
                       phone_flash=s.phone_flash, drop_at=3000, rescan_at=18000, until=28000,
                       expect="", **s.handles)


def link_loss(s):
    """Ausser Reichweite: Druck vor dem bemerkten Abriss kommt nach der Rueckkehr an."""
    Sim("linkloss").run(30, s.button_flash, clicks(13000, 2), test="linkloss",
                        phone_flash=s.phone_flash, until=25000, expect="0200",
                        attenuation=[(0, 40), (10000, 40), (10001, 120), (16500, 120),
                                     (16501, 40)], **s.handles)


def stranger(s):
    """Ohne Kopplung kein Zugriff auf HID, und die Verbindung wird wieder frei."""
    Sim("stranger_paired").run(40, s.button_flash, test="stranger", other=1)
    r = Sim("stranger_fresh").run(90, new_flash(), test="stranger")
    expect("getrennt" in r.phone_log, "Verbindung blieb belegt")


def intruder(s):
    """Ein zweites Geraet kann nicht koppeln, das erste funktioniert danach weiter."""
    for other in (0, 1):  # 0: ahmt sogar die Adresse des gekoppelten Handys nach
        r = Sim(f"intruder_{other}").run(40, s.button_flash, test="intruder", other=other)
        returning(f"intruder_{other}_after", s, button_flash=r.button_flash)


def pair_without_press(s):
    """Koppeln klappt sofort, gilt aber nur mit Knopfdruck. Ein Druck davor zaehlt nicht, langes Halten und 4x auch nicht."""
    r = Sim("no_press").run(45, new_flash(), clicks(4500, 1) + clicks(12000, 1, hold=1500) + clicks(15000, 4),
                            test="unapproved", scan_at=5000, expect="")
    at = int(re.search(r"getrennt nach (\d+) ms", r.phone_log).group(1))
    expect(29000 <= at <= 32000, f"Kopplung nach {at} ms statt etwa 30 s geloescht")
    n = led_flashes(r, 8000, 28000)
    expect(n >= 80, f"LED fordert nicht zum Druecken auf: {n} Blitze in 20 s")
    n = led_flashes(r, 34000, 44000)
    expect(n == 0, f"LED blinkt nach Ablauf weiter: {n} Blitze in 10 s")
    # Der Knopf hat die Kopplung wirklich vergessen: ein anderes Handy kommt zum Zug
    Sim("no_press_after").run(15, r.button_flash, clicks(3000, 1) + clicks(8000, 1), test="pair",
                              until=12000, expect="0100", other=1)


def pair_interrupted(s):
    """Batterie heraus, bevor die Kopplung bestaetigt ist: sie gilt nicht."""
    r = Sim("interrupted").run(12, new_flash(), test="unapproved", until=10000, expect="")
    expect(b"bt/keys" in r.button_flash[STORAGE:], "Test prueft nichts: kein Schluessel gespeichert")
    Sim("interrupted_after").run(15, r.button_flash, clicks(3000, 1) + clicks(8000, 1), test="pair",
                                 until=12000, expect="0100", other=1)


def pair_legacy(s):
    """Das alte, abhoerbare Koppelverfahren wird abgelehnt, ohne nach einem Druck zu fragen."""
    r = Sim("legacy").run(45, new_flash(), clicks(12000, 1), test="intruder", scan_at=5000,
                          phone=PHONE_LEGACY)
    expect(b"bt/keys" not in r.button_flash[STORAGE:], "Schluessel trotzdem gespeichert")
    n = led_flashes(r, 7000, 11000)
    expect(n == 0, f"LED fordert zum Druecken auf: {n} Blitze")


def unpair(s):
    """7x loescht die Kopplung, danach laesst sich neu koppeln."""
    Sim("unpair").run(30, s.button_flash, clicks(6000, 7) + clicks(12000, 1), test="unpair",
                      phone_flash=s.phone_flash)


def switch_off(s):
    """4x aus: kein Funk, Druecke bewirken nichts. 4x ein: verbindet sich wieder und steuert."""
    r = Sim("off").run(35, s.button_flash, clicks(5000, 4) + clicks(10000, 1) + clicks(12000, 2) + clicks(14000, 7)
                       + clicks(18000, 1, hold=1500) + clicks(21000, 4) + clicks(27000, 1),
                       test="off", phone_flash=s.phone_flash, rescan_at=20500, until=32000, expect="0100",
                       **s.handles)
    for start, end, want, what in ((5000, 9000, 1, "aus"), (9900, 17900, 3, "Druck, waehrend er aus ist"),
                                   (18000, 20900, 0, "langes Halten"), (21000, 26900, 4, "ein")):
        n = led_flashes(r, start, end)
        expect(n == want, f"LED bei '{what}': {n} statt {want}")
    returning("off_after", s, button_flash=r.button_flash)


def off_without_phone(s):
    """Aus auch ohne Verbindung, und aus dem ausgeschalteten Zustand geht 5x."""
    r = Sim("off_alone").run(40, s.button_flash, clicks(3000, 4) + clicks(35000, 5))
    expect(reboot(r)[0] == "maintenance", "5x startet den Wartungsmodus nicht, wenn er aus ist")
    Sim("off_silent").run(30, s.button_flash, clicks(1000, 4) + clicks(21500, 4) + clicks(27000, 1), test="silent",
                          phone_flash=s.phone_flash, scan_at=3000, rescan_at=21000, until=29000)


def sleeping(s, name):
    """Stand mit 1 Stunde Auto-Sleep"""
    return Sim(name).run(25, s.button_flash, maintenance=True, test="prefs", before="01010203005e0101",
                         write="01010203005e0111").button_flash


def auto_sleep(s):
    """Eine Stunde nach dem letzten wirksamen Druck ist der Funk aus. Der naechste weckt und kommt an."""
    r = Sim("sleep").run(3700, sleeping(s, "sleep_prefs"), clicks(60000, 1) + clicks(1800000, 1, hold=1500)
                         + clicks(3675000, 1, hold=1500) + clicks(3681000, 2), test="off", phone_flash=s.phone_flash,
                         drop_at=3670000, rescan_at=3680500, until=3695000, expect="01000200", **s.handles)
    at = int(re.search(r"getrennt nach (\d+) ms", r.phone_log).group(1))
    expect(3660000 <= at <= 3664000, f"eingeschlafen nach {at} ms")
    n = led_flashes(r, 3600000, 3680900)
    expect(n == 0, f"LED leuchtet beim Einschlafen oder langen Halten: {n}")


def auto_sleep_switch_on(s):
    """4x bei schlafendem Knopf schaltet ein: wer ihn fuer aus haelt, bekommt, was er will."""
    r = Sim("sleep_on").run(3710, sleeping(s, "sleep_on_prefs"), clicks(3650000, 4) + clicks(3700000, 1),
                            test="silent", phone_flash=s.phone_flash, scan_at=3605000, rescan_at=3649000)
    n = led_flashes(r, 3650000, 3655000)
    expect(n == 4, f"LED: {n} statt 4 Blitze")


def no_auto_sleep(s):
    """Ab Werk schlaeft er nie ein, und 4x bleibt auch mit Auto-Sleep aus."""
    returning_s = Sim("sleep_never").run(3700, s.button_flash, clicks(3690000, 1), test="return",
                                         phone_flash=s.phone_flash, until=3695000, expect="0100", **s.handles)
    expect("getrennt" not in returning_s.phone_log.split("report")[0], "trennt ohne Auto-Sleep")
    Sim("sleep_off").run(3720, sleeping(s, "sleep_off_prefs"), clicks(3000, 4) + clicks(3640000, 1)
                         + clicks(3700000, 4), test="silent", phone_flash=s.phone_flash, scan_at=3590000,
                         rescan_at=3699000)


def maintenance_enter(s):
    r = Sim("maint_enter").run(10, s.button_flash, clicks(2000, 5))
    expect(reboot(r)[0] == "maintenance", "5x startet den Wartungsmodus nicht")


def maintenance_exit(s):
    """Ein Druck beendet, aber erst beim Loslassen."""
    r = Sim("maint_exit").run(10, s.button_flash, clicks(3000, 1, hold=1000), maintenance=True)
    mode, at = reboot(r)
    expect(mode == "remote" and 4000 <= at <= 4200, f"Ende durch Druck: {mode} nach {at} ms")


def maintenance_timeout(s):
    r = Sim("maint_timeout").run(310, s.button_flash, maintenance=True)
    n = led_flashes(r, 30000, 60000)
    expect(18 <= n <= 22, f"Wartungsmodus: {n} statt etwa 20 Blitze in 30 s")
    mode, at = reboot(r)
    expect(mode == "remote" and 299000 <= at <= 302000, f"Zeitlimit: {mode} nach {at} ms")


def prefs(s):
    """Einstellungen im Wartungsmodus aendern: sie bleiben, wirken im Betrieb und lassen die Kopplung in Ruhe."""
    default, changed = "01010203005e0101", "0104050006580240"
    r = Sim("prefs").run(25, s.button_flash, maintenance=True, test="prefs", before=default, write=changed)
    # Lauter, leiser (Doppelklick mit 450 ms Pause), 3x ohne Aktion, lang = stumm
    u = returning("prefs_used", s, button_flash=r.button_flash, expected="080010002000",
                  presses=clicks(5000, 1) + clicks(6500, 2, pause=450) + clicks(8500, 3)
                  + clicks(10300, 1, hold=1000))
    n = led_flashes(u, 4900, 12000)
    expect(n == 0, f"LED blinkt trotz Abschalten: {n} Blitze")
    Sim("prefs_again").run(25, u.button_flash, maintenance=True, test="prefs", before=changed, write=default)


def update(s):
    """Upload im Wartungsmodus. Danach sind Kopplung und Abo unveraendert."""
    new = IMAGE_NEW.read_bytes()
    r = Sim("update").run(200, s.button_flash, maintenance=True, test="update",
                          phone_flash=new_flash(slot1=new), size=len(new))
    expect(reboot(r)[0] == "remote", "kein Neustart nach dem Update")
    n = led_flashes(r, 20000, 50000)
    expect(n >= 120, f"LED blinkt beim Hochladen nicht schnell: {n} Blitze in 30 s")
    at = r.button_flash.find(new)
    expect(SLOT1 <= at < SLOT1 + SLOT_SIZE, "Image liegt nicht unveraendert in Slot 1")
    end = SLOT1 + SLOT_SIZE
    expect(r.button_flash[end - 16:end] == MAGIC, "Image nicht als test markiert")
    expect(image_ok(r.button_flash, SLOT1) == 0xFF, "Image ist schon endgueltig gesetzt")
    adr = [re.search(r"gefunden (\S+)", x.phone_log).group(1) for x in (s, r)]
    expect(adr[0] != adr[1], "Wartungsmodus nutzt dieselbe Adresse")
    returning("update_after", s, button_flash=r.button_flash)


def confirm(s):
    """Nur ein beim Handy angekommener Druck bestaetigt ein neues Image."""
    flash = bytearray(s.button_flash)
    mark_unconfirmed(flash)
    r = returning("confirm_press", s, button_flash=flash)
    expect(image_ok(r.button_flash) == 0x01, "Druck hat nicht bestaetigt")
    r = returning("confirm_none", s, button_flash=flash, presses=clicks(5000, 1, hold=1500),
                  expected="")
    expect(image_ok(r.button_flash) == 0xFF, "ohne gueltigen Druck bestaetigt")
    r = Sim("confirm_offline").run(15, flash, clicks(3000, 1))
    expect(image_ok(r.button_flash) == 0xFF, "Druck ohne Handy hat bestaetigt")


def confirm_lost(s):
    """Druck, waehrend das Handy schon weg, der Abriss aber noch nicht bemerkt ist."""
    flash = bytearray(s.button_flash)
    mark_unconfirmed(flash)
    r = Sim("confirm_lost").run(30, flash, clicks(13000, 1), test="lost",
                                phone_flash=s.phone_flash,
                                attenuation=[(0, 40), (10000, 40), (10001, 120)])
    expect(image_ok(r.button_flash) == 0xFF, "nicht angekommener Druck hat bestaetigt")


def confirm_denied(s):
    flash = bytearray(s.button_flash)
    mark_unconfirmed(flash)
    r = Sim("confirm_denied").run(20, flash, maintenance=True, test="confirm_denied")
    expect(image_ok(r.button_flash) == 0xFF, "per Funk bestaetigt")


SCENARIOS = [battery_change, pending_press, pending_expired, link_loss, stranger, intruder,
             pair_without_press, pair_interrupted, pair_legacy, unpair, switch_off, off_without_phone, auto_sleep, auto_sleep_switch_on, no_auto_sleep, maintenance_enter, maintenance_exit, maintenance_timeout, update,
             prefs, confirm, confirm_lost, confirm_denied]


def attempt(func, *args):
    start = time.monotonic()
    try:
        return func, func(*args), None, time.monotonic() - start
    except Exception as e:  # jedes Problem ist ein Fehlschlag, kein Abbruch der uebrigen
        return func, None, f"{type(e).__name__}: {e}", time.monotonic() - start


def main():
    wanted = [f for f in SCENARIOS if not sys.argv[1:] or f.__name__ in sys.argv[1:]]
    WORK.mkdir(parents=True, exist_ok=True)
    failed = 0
    _, state, error, secs = attempt(pair)
    print(f"{'FAIL' if error else 'ok  '} pair ({secs:.0f} s) {error or ''}", flush=True)
    if error:
        sys.exit(1)
    with ThreadPoolExecutor(max_workers=6) as pool:
        for func, _, error, secs in pool.map(lambda f: attempt(f, state), wanted):
            failed += bool(error)
            print(f"{'FAIL' if error else 'ok  '} {func.__name__} ({secs:.0f} s) {error or ''}",
                  flush=True)
    print(f"Funktests: {'FEHLGESCHLAGEN' if failed else 'alle bestanden'}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
