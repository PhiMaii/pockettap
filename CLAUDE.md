# PocketTap

Bluetooth-Fernbedienung für Musik am iPhone auf Basis eines fertigen BLE-Knopfs (Holyiot-21011) für die
Jackentasche. Die Firmware schreiben wir selbst und von Grund auf (Zephyr + MCUboot), dazu eine statische
Web-Bluetooth-Seite für Einstellungen und Updates.

Antworte auf Deutsch. Der Nutzer kann programmieren, kennt C/C++ und Embedded aber wenig: Fachbegriffe kurz erklären.

## Sicherheitsregeln (gehen allem anderen vor)

1. Nie Mass Erase, `nrf52_recover`, `pyocd erase --chip` oder Schreibzugriffe auf UICR/APPROTECT. Sperrt sich der
   Chip, lässt er sich mit diesem ST-Link nicht mehr öffnen. Auch prüfen, dass Firmware und Startup-Dateien
   APPROTECT nicht aktivieren.
2. Nur seitenweise löschen und schreiben. Vor JEDEM Löschen oder Flashen: Befehl zeigen, erklären, auf das OK des
   Nutzers warten.
3. Nur mit einem der zwei Knöpfe arbeiten, der zweite bleibt original.
4. Dateien in `backup/` nie ändern. Vor dem ersten Flash Größe prüfen und SHA-256 notieren.
5. `backup/` und private Signaturschlüssel stehen in `.gitignore` und kommen nie in ein Repo.
6. Klar sagen, was getestet ist und was nicht. Keine Behauptungen ohne Ausgabe als Beleg.

## Zusammenarbeit

- In Phasen arbeiten, nach jeder Phase anhalten und das Ergebnis zeigen.
- Vor großen Installationen fragen, auch vor der Einrichtung von WSL/BabbleSim.
- Der Nutzer übernimmt alles Physische (Kabel, Knopf, Batterie, iPhone). Jeweils genau sagen, was zu tun und worauf
  zu achten ist.
- Abweichungen von den Technik-Vorgaben begründen.

## Hardware

| Was | Wert | Beleg |
|---|---|---|
| Modul | Holyiot-21011 V1.0, nRF52832 (Variante AAE1), 512 KB Flash, 64 KB RAM, CR2032, 2 Stück | ausgelesen |
| Taster | P0.31, active HIGH | am Gerät bestätigt |
| Taster-Pull | Original nutzt keinen internen Pull; externer Pulldown | Pulldown nur laut fremdem Projekt |
| Quarz | 32,768 kHz vorhanden und läuft, also LFXO verwenden | getestet |
| DC/DC | einschalten | Original nutzt ihn |
| LED | P0.30, active LOW | am Gerät bestätigt |
| Sensorversorgung | P0.08, auf LOW lassen | fremdes Projekt, nicht bewiesen |
| APPROTECT | aus, Chip ist nicht gesperrt | ausgelesen |
| Original-Firmware | Nordic-SoftDevice, Bootloader bei 0x27000, UICR[0x10001014] = 0x27000 | ausgelesen |

P0.30 und P0.08 sind in der Original-Firmware Ausgänge. Das passt zu den Angaben, beweist sie aber nicht.

Backup: `backup/backup.bin` = ganzer Flash (0x0, 0x80000), `backup/uicr.bin` = UICR (0x10001000, 0x400).
Am 01.01.2027 per OpenOCD erneut ausgelesen und bitgenau identisch. SHA-256:

```
a77995d4bc9094c0dbdbd17ddfc1a26a4b4c9a923c107d31838b514113d4e58f  backup.bin  (524288 Bytes)
23a043b48c8e21ea20f5550c8972f9857b7173a6d31a49cd36a7e28ae0ab24b4  uicr.bin    (1024 Bytes)
```

## Programmer (Windows)

- "Mini Debugger", ein ST-Link mit USB-C. Treiber und pyOCD 0.47.0 sind installiert.
- Kabel: Rot 3V3 an VDD, Gelb SWDIO an DIO, Grün SWCLK an CLK, Schwarz neben Grün (GND) an GND.
- Lila ist 5 V und darf NIE an den Knopf.
- Die Batterie muss raus sein, solange Rot angeschlossen ist.
- Lesen: `pyocd commander -t cortex_m -f 1000000`
- `-t nrf52832` scheitert mit "STLink error (29): Bad AP", weil dieser ST-Link den CTRL-AP verweigert.
- Flashen: OpenOCD mit ST-Link im DAP-Direct-Modus (`dapdirect_swd`). Das OpenOCD aus der STM32CubeIDE
  (`C:\ST\STM32CubeIDE_2.2.0\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.openocd.win32_*\tools\bin\openocd.exe`)
  enthält den Flash-Treiber `nrf5`, aber keine `target/nrf52.cfg`. Deshalb eigene Konfiguration in `tools/openocd/`.
- Stand 01.01.2027: Lesen und Chip-Erkennung über OpenOCD getestet (`tools/openocd/readonly.cfg`, 0x10000100 =
  0x00052832). Schreiben und Löschen einer leeren Seite (0x7F000) getestet, Flash und UICR danach identisch mit dem
  Backup (`tools/openocd/test-page.cfg`).
- Schreibende Abläufe nutzen `tools/openocd/nrf52-guarded.cfg`: prüft DEVICEID und APPROTECT, zeigt ohne
  `-c "set GO 1"` nur den Plan. Firmware: `flash-firmware.cfg`, Eingaben liegen in `build/flash/`.
- 01.01.2027: v0.1.0 auf den Knopf mit DEVICEID 0x2b20fb18 geflasht. Flash danach genau wie erwartet, UICR unverändert,
  Quarz, DC/DC und Watchdog laufen, Werbung "PocketTap" am PC empfangen. Die
  Original-Firmware zurückzuspielen ist nicht getestet.
- 01.01.2027: iPhone-Test laut Nutzer komplett bestanden (Koppeln, 1x/2x/3x, langes Halten, Bildschirmtastatur,
  Reichweite, Batteriewechsel, 7x mit neuem Koppeln). Damit ist Phase 2 fertig. Die LED blinkt (P0.30 bestätigt).
- 01.01.2027: Phase 3 am Gerät bestanden. Funk-Update 0.1.0 -> 0.1.1 per `ptap.py` (60 bis 144 s), Rückfall ohne
  Tastendruck nach Batteriewechsel, Übernahme nach Druck, Kopplung bleibt erhalten, Wartungsmodus 142 s am Stück
  verbunden.
- 01.01.2027: 0.1.2 läuft auf dem Knopf und ist bestätigt (ausgelesen). Koppeln mit Bestätigungsdruck klappte am
  Kabel (3,3 V). Davor scheiterten zwei Versuche mit Batterie: Kopplung nie gespeichert, danach lief wieder 0.1.1.
  Später laut Nutzer auch mit Batterie bestanden (Druck nach ca. 5 s), ebenso das Wiederverbinden. Ursache der zwei
  Fehlversuche offen; beim zweiten lagen ca. 10 s zwischen Antippen und Druck. Das iPhone zeigt "Koppeln" erst NACH dem
  Knopfdruck, weil der Knopf vorher nicht antwortet.
- 01.01.2027: 0.2.0 gebaut (neuer Koppelablauf, Einstellungen, `CONFIG_BT_RX_STACK_SIZE` 1200 -> 2048, weil das
  Speichern einer Kopplung samt Aufräumen rechnerisch ca. 1270 Bytes braucht). Danach laut Nutzer am Gerät bestanden:
  Update 0.1.2 -> 0.2.0 über die Webseite in Chrome, Geste auf der Webseite geändert und am iPhone wirksam.
  Ebenso der neue Koppelablauf: Fenster am iPhone kommt sofort, Druck bestätigt, ohne Druck wird die Kopplung
  verworfen. Damit ist Phase 4 fertig. Offen ist nur Phase 5 (Alltagstest, Batterieverbrauch).
- 01.01.2027: 0.3.0 (4x aus/ein, Abfrage der Musik-App) läuft auf dem Knopf. Laut Nutzer klappt Aus- und Einschalten.
  Spotify bot dabei über den Apple Media Service an: Play, Pause, Play/Pause, vor, zurück, lauter, leiser, vor- und
  zurückspulen. Liken (Befehl 11) fehlte, also geht "Titel liken" mit Spotify auf diesem Weg nicht.
- 01.01.2027: 0.4.0 = 0.3.0 ohne die Abfrage der Musik-App, dafür mit Auto-Sleep. In der Simulation getestet, am Gerät
  noch NICHT, deshalb fehlt sie in `versions.json`. Auf dem Testknopf liegt noch der alte Eintrag `ptap/music` im
  Flash, er stört nicht.
- Der getestete Knopf hat FICR.DEVICEID 0x2b20fb18 / 0x5708a4a8. Vor jedem Schreiben prüfen, damit nie versehentlich
  der zweite Knopf beschrieben wird.

## Ziel v1

Fernbedienung, ohne App am iPhone:
- 1x Play/Pause, 2x nächster, 3x vorheriger Titel, 4x aus/ein (ab 0.3.0), 5x Wartungsmodus, 7x Kopplung löschen.
- Druck ab 0,8 s: ab Werk ignoriert, Aktion aber einstellbar.
- Verbindet sich selbst wieder. Ein Druck ohne Verbindung wird ca. 6 s gemerkt und nachgeholt.
- Batteriestand über den Battery Service.

Webseite (statisch, Web Bluetooth, Chrome am PC; iPhone über Bluefy nur als Bonus; https://pockettap.phimai.net):
- Einstellungen: Aktion je Geste (Play/Pause, vor, zurück, lauter, leiser, stumm, nichts), Klick-Tempo, LED an/aus.
- Anzeige: Batterie und Firmware-Version.
- Firmware-Update: Datei wählen, hochladen, Fortschritt, Neustart.

Nicht in v1: Klopfsteuerung, Präsentationsmodus, Home Assistant, iPhone-App.

Fertig, wenn der Knopf einen Tag in der Jacke zuverlässig läuft, sich nach Reichweitenverlust selbst verbindet und
am PC in Chrome eine Geste geändert und ein Update eingespielt werden kann.

## Technik

- Zephyr v4.4.3 mit SDK 1.0.1 und MCUboot, per sysbuild (damit hat ein Prototyp gebaut). Eigenes Out-of-tree-Board;
  `BOARD_ROOT` als absoluten Pfad an sysbuild übergeben.
- BLE HID over GATT, nur Consumer Control, keine Buchstabentasten (sonst verschwindet die iOS-Bildschirmtastatur).
  Report Map von Anfang an mit ALLEN Aktionen inkl. Lautstärke und Stumm, weil iOS sie zwischenspeichern kann.
- Appearance 961 (Tastatur), HID-Zugriffe nur verschlüsselt, Just Works, ein gekoppeltes Handy.
- Koppeln gilt nur mit Knopfdruck. Ab 0.2.0 koppelt das Handy sofort, danach blinkt die LED schnell und der Knopf
  wartet 25 s auf 1x, 2x oder 3x (langes Halten zählt nicht). Bis dahin sendet er keine Tasten. Ohne Druck oder bei
  Neustart davor löscht er die Kopplung; am iPhone muss man sie dann ebenfalls entfernen. Der Vermerk `ptap/open`
  steht VOR den Schlüsseln im Flash. Kopplungen aus 0.1.2 haben keinen Vermerk und bleiben gültig.
  (0.1.2 fragte schon vor der Antwort ans Handy, dadurch kam dessen Fenster erst nach dem Druck.)
- Einstellungen: 8 Bytes, Format in `firmware/src/prefs.h`, im Flash unter `ptap/prefs`, per GATT-Dienst
  `b1f50001-...` nur im Wartungsmodus. Sie gelten nach dem Neustart. Mindestens eine Geste braucht eine Aktion, sonst
  ließe sich kein Update mehr bestätigen. "LED aus" betrifft nur das Blinken nach einem Druck.
- Aus (4x): nur der Funk ist aus, kein System OFF. So erkennt der Taster weiter ganze Klickfolgen, und der
  Mehrverbrauch ist laut Datenblatt klein. Andere Gesten bewirken nichts außer 1 s Licht, nur 5x geht weiter. Der
  Zustand steht nicht im Flash: nach Batteriewechsel oder Absturz ist der Knopf ein. Während eine Kopplung auf ihren
  Druck wartet, zählt 4x nicht.
- Auto-Sleep: nach 1 bis 15 h ohne wirksamen Druck geht der Funk aus, ab Werk nie. Stunden in Byte 7, Bits 4-7 der
  Einstellungen. Ein Druck mit Aktion weckt und wird nachgeholt, eine Geste ohne Aktion nicht. 4x im Schlaf schaltet
  ein. Ältere Firmware lehnt Werte über 0 ab und nimmt dann Werkseinstellungen.
- LED blinkt beim Hochladen eines Updates schnell (ab 0.1.2).
- Verbindung: Intervall 45-60 ms, Latency 29, Timeout 6 s. Werbung erst schnell, dann ca. 1022,5 ms.
- Taster-Interrupt über `sense-edge-mask`. Im Betrieb kein Logging und keine serielle Schnittstelle.
- Gestenerkennung als reine C-Logik mit Tests auf dem PC.
- Bei Absturz Neustart statt Hängenbleiben.

Flash-Aufteilung:

| Bereich | Start | Größe |
|---|---|---|
| MCUboot | 0x0 | 48 KB (0xC000) |
| Slot 0 | 0xC000 | 0x36000 |
| Slot 1 | 0x42000 | 0x36000 |
| Settings | 0x78000 | 24 KB |

Der Prototyp belegte ca. 166 KB je Slot.

Wartungsmodus:
- Neustart in einen eigenen Modus (Flag in GPREGRET2) mit eigener Bluetooth-Adresse und eigenem Namen, ohne HID.
  Grund: Web Bluetooth sperrt den HID-Dienst.
- Enthält SMP/MCUmgr fürs Update und einen eigenen GATT-Dienst für die Einstellungen.
- Ohne Verbindung nach 5 min zurück, ein Druck beendet ihn.
- Keine Kopplung zulassen und die gespeicherte Kopplung nicht verändern.

Updates:
- ECDSA-P256-signiert mit eigenem Schlüssel. Den Nutzer daran erinnern, ihn zu sichern.
- Neues Image nur als "test" markieren. Erst ein Tastendruck danach bestätigt es, sonst stellt MCUboot beim nächsten
  Neustart die alte Version wieder her.

## Fallen aus dem Prototyp

- Dynamische GATT-Dienste VOR `bt_enable()` registrieren, sonst `-EINVAL`.
- Zephyr registriert den SMP-Dienst auch bei dynamischer Registrierung automatisch. Im Normalbetrieb vor
  `bt_enable()` abmelden, sonst kann jeder in Reichweite darauf zugreifen. Per Test prüfen.
- Nach Koppeln, Neustart und Batteriewechsel muss das Notify-Abo (CCC) erhalten bleiben.
- BabbleSim hat sich für Tests von Koppeln, Gesten, Wiederverbinden und Update-Upload bewährt. Es braucht Linux,
  also ggf. WSL.

- `bt_gatt_notify_cb` meldet "gesendet" schon bei der Übergabe an den Funkteil. Ob das Handy das Paket bekam, zeigt
  nur `conn->in_ll == 0` (`hid_all_received()`, nutzt Zephyrs internen Header).
- `bt_le_adv_stop()` löst `recycled()` aus. Wer dort die Werbung neu startet, baut leicht eine Endlosschleife.
- Lehnt Zephyr eine Kopplung ab, löscht es den gespeicherten Schlüssel zu (Identität, Adresse). Deshalb nutzt der
  Wartungsmodus Identität 1.
- `CONFIG_MCUMGR_GRP_IMG_ALLOW_CONFIRM_NON_ACTIVE_SLOT` ist ab Werk an und würde den Rückfall aushebeln.
- `CONFIG_BT_SMP_SC_PAIR_ONLY` steckt im Format der gespeicherten Schlüssel: Wer es ändert, verwirft vorhandene
  Kopplungen (Wechsel 0.1.1 <-> 0.1.2). Deshalb bleibt es aus.
- Nach dem Neustartbefehl ist der Knopf oft weg, bevor seine Antwort ankommt. Das ist Erfolg, kein Fehler.
- BabbleSim: Dämpfung wirkt nur mit `-defmodem=BLE_simple`.
- MCUboot "swap using offset": Updates liegen in Slot 1 ab der zweiten Seite (0x43000), die alte Version nach dem
  Tausch ab der ersten. Deshalb zeigt `ptap.py status` nach einer Übernahme keinen Slot 1. Das ist normal.
- Zwei Images mit gleicher Prüfsumme in beiden Slots: "confirm" trifft das laufende. Test-Updates brauchen eine
  eigene Version.

## Bauen und Testen

In WSL mit `bash` aus `scripts/`, Werkzeuge liegen in `~/pockettap-ws`:
`build.sh` (Firmware + MCUboot), `test-host.sh` (Gesten, Batterie), `test-bsim.sh [Szenario ...]` (Funktests),
`check-image.sh` (APPROTECT/UICR, Adressen, Signatur; vor jedem Flashen). Simuliert sind weder MCUboot noch LED,
Watchdog und Batteriemessung.

Webseite (`web/`, ohne Abhängigkeiten): `python scripts/web.py`, dann http://localhost:8080 in Chrome. Tests:
`node --test tests/web/test.mjs` (Datenformate, Ablauf gegen `tests/web/fake-button.js`).

Zwei Sprachen: Die Seiten unter `web/en/` haben denselben Aufbau wie die deutschen, nur andere Texte (`hilfe/` ->
`en/help/`, `einstellungen/` -> `en/settings/`), und nutzen deren Skripte und Stile. Texte im Code stehen als
`t("deutsch", "english")` nebeneinander (`web/lang.js`), in `versions.json` als `notes_en` und `warning_en`. Wer eine
Seite ändert, ändert beide, die Tests vergleichen sie.

`web/hilfe/` ist die Fragenfolge bei Problemen, Inhalt in `steps.js`. Ändert sich das Verhalten des Knopfs (LED, Zeiten,
Koppeln), dort nachziehen.

`web/sw.js` (Service Worker) macht die Seite offline nutzbar und installierbar: online immer frisch, sonst aus dem
Speicher. Neue Dateien in `web/` gehören in seine Liste `FILES`, die Tests prüfen das. Auf `localhost` ist er aus
(`offline.js`), und der eingebaute Browser von Claude Code lässt ihn nicht zu: zum Testen echtes Chrome mit 127.0.0.1.

Nach einem Update zählt die Seite 15 s herunter und fordert dann zum bestätigenden Druck auf. Ob er ankam, kann sie nicht
sehen, das zeigt nur die LED.

`web/index.html` ist die Landingpage mit virtuellem Knopf (`landing.js`, `music.js`). `gestures.js` folgt den Regeln von
`firmware/src/gesture.c`: Wer dort Zeiten oder Gesten ändert, zieht sie hier nach. Das Tool liegt in
`web/einstellungen/`.

Jeder Push auf `main` mit Änderungen in `web/` oder `tests/web/` veröffentlicht `web/` über GitHub Pages
(`.github/workflows/webseite.yml`). Web Bluetooth braucht dort HTTPS. Die Version im Footer trägt dabei
`scripts/stamp-web.sh` ein (Anzahl der Commits an `web/`), auch in `sw.js`. Lokal steht dort "lokale Fassung".

Nichts auf der Seite darf beim Verbinden, Speichern, Neustart oder Update springen: Plätze fest reservieren statt
Elemente ein- und auszublenden. Wechselt der Inhalt rechts ganz, blendet `setState()` über.

Neue Version auf die Seite bringen: `pockettap-X.Y.Z.bin` nach `web/einstellungen/firmware/` kopieren und in `versions.json` eintragen
(`version`, `date`, `notes`, `notes_en`, optional `warning` und `warning_en`). Die Tests prüfen Datei und Nummer. Nur am Gerät getestete Versionen
eintragen, denn die Seite schlägt die neueste vor.

Das Protokoll der Seite (`web/einstellungen/log.js`) liegt nur im localStorage des Browsers, höchstens 500 Einträge.
Der Batterieverlauf (`battery.js`, Zeichnung in `chart.js`) liest daraus die Einträge "Verbunden" mit "Batterie N %" und "Connected" mit "battery N%".
Wer diesen Text in `app.js` ändert, muss auch `readings()` anpassen. Ein Anstieg ab 25 Punkten gilt als
neue Batterie, eine Schätzung gibt es ab 7 Tagen und 10 Punkten Verbrauch.

Funk-Update vom PC (Windows): `tools/update/.venv/Scripts/python tools/update/ptap.py status` bzw. `update DATEI`,
Knopf vorher mit 5x in den Wartungsmodus. Tests: `test_ptap.py DATEI`. Update-Dateien liegen in `build/update/`.

## Phasen

0. Umgebung prüfen, Backup prüfen, OpenOCD nur lesend testen.
1. Firmware: Fernbedienung, Wartungsmodus, Funk-Update. Bauen und testen.
2. Nach OK einen Knopf flashen und zurücklesen. Danach iPhone-Test: Koppeln, 1x/2x/3x, außer Reichweite und zurück,
   Batteriewechsel, 7x.
3. Funk-Update am echten Gerät, auch den Rückfall auf die alte Version.
4. Einstellungen in der Firmware, dann die Webseite. Ab hier möglichst nur noch per Funk aktualisieren.
5. Alltagstest über einen Tag und Batterieverbrauch beurteilen.
