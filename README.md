# PocketTap

Ein kleiner Bluetooth-Knopf für die Jackentasche, der die Musik am iPhone steuert. Ohne App: Das Handy sieht ihn als
Fernbedienung.

Als Gerät dient ein fertiger BLE-Knopf, der Holyiot-21011 mit nRF52832 und CR2032-Batterie. Die Firmware ist neu
geschrieben, auf Basis von [Zephyr](https://zephyrproject.org) und [MCUboot](https://www.mcuboot.com). Dazu kommt eine
Webseite, die den Knopf per Web Bluetooth einstellt und aktualisiert.

*English: custom Zephyr firmware that turns a Holyiot-21011 BLE button into a music remote for iPhone, with a Web
Bluetooth page for settings and firmware updates. Documentation is in German.*

## Bedienung

| Geste | Wirkung |
|---|---|
| 1× drücken | Play / Pause |
| 2× drücken | Nächster Titel |
| 3× drücken | Vorheriger Titel |
| Lang halten (ab 0,8 s) | Nichts, aber einstellbar |
| 4× drücken | Aus- und wieder einschalten (ab 0.3.0) |
| 5× drücken | Wartungsmodus für Einstellungen und Updates |
| 7× drücken | Kopplung mit dem Handy löschen |

Die Aktionen der ersten vier Gesten lassen sich ändern, auch auf Lauter, Leiser und Stumm.

**Ausschalten:** Nach 4× leuchtet die LED eine Sekunde, der Funk ist aus und kein Druck erreicht mehr das Handy. Nach
erneut 4× blinkt sie viermal und der Knopf verbindet sich wieder. Nach einem Batteriewechsel ist er immer ein.

**Auto-Sleep (ab 0.4.0):** Auf Wunsch geht der Funk nach 1, 2, 4 oder 8 Stunden ohne Druck von selbst aus. Der nächste
Druck weckt den Knopf und wird nachgeholt, sobald er wieder verbunden ist. Ab Werk ist das aus.

**Koppeln:** In den Bluetooth-Einstellungen auf „PocketTap“ tippen und bestätigen. Danach blinkt die LED schnell. Erst
ein Druck auf den Knopf innerhalb von 25 Sekunden macht die Kopplung gültig, sonst löscht er sie wieder. So kann sich
niemand unbemerkt verbinden.

## Webseite

<https://pockettap.phimai.net> zeigt mit einem virtuellen Knopf, was PocketTap macht.

<https://pockettap.phimai.net/einstellungen/> stellt den echten Knopf ein, in Chrome oder Edge am PC: 5× drücken und
verbinden.

Die Einstellungen zeigen Batterie samt Verlauf und Version, ändern Gesten, Klick-Tempo, LED und Auto-Sleep und spielen Updates
ein. Eine neuere Version wird vorgeschlagen. Ältere Versionen und eigene Dateien gehen auch. Ein Protokoll hält
Verbindungen und Updates fest. Es bleibt im Browser und wird nirgendwohin gesendet.

Klappt etwas nicht, führt die [Hilfe](https://pockettap.phimai.net/hilfe/) mit ein paar Fragen zur Lösung. Alle Seiten
gibt es auch auf [Englisch](https://pockettap.phimai.net/en/). In Chrome lässt sich die Seite als App installieren, nach
dem ersten Besuch geht sie auch ohne Internet.

Zum Entwickeln läuft sie auch lokal: `python scripts/web.py`, dann <http://localhost:8080>.

Ein Update gilt erst, wenn danach ein Tastendruck beim Handy angekommen ist. Sonst kehrt der Knopf beim nächsten
Neustart zur alten Version zurück. Eingespielt wird nur, was mit dem eigenen Schlüssel signiert ist.

Dasselbe geht ohne Browser mit [tools/update/ptap.py](tools/update/ptap.py).

## Selbst bauen

Gebaut wird unter Linux oder WSL. Die Skripte erwarten in `~/pockettap-ws` (änderbar über `POCKETTAP_WS`) einen
west-Arbeitsordner mit Zephyr v4.4.3, dem Zephyr SDK 1.0.1 in `zephyr-sdk-1.0.1/`, einer Python-Umgebung in `.venv/`
und für die Funktests BabbleSim in `tools/bsim/`.

```
scripts/keygen.sh       # einmalig: eigenen Signaturschlüssel erzeugen und sichern
scripts/build.sh        # Firmware und MCUboot
scripts/check-image.sh  # Speicherbereiche, Chip-Sperre und Signatur prüfen
```

Ohne den Schlüssel in `keys/` lassen sich später keine Funk-Updates mehr einspielen. Er gehört nie in ein Repository.

### Erster Flash

> **Vorsicht, hier kann man den Knopf dauerhaft unbrauchbar machen.** Vorher die Original-Firmware auslesen und
> sichern. Keinen Mass Erase verwenden und weder UICR noch APPROTECT beschreiben: Ein gesperrter Chip lässt sich mit
> einem ST-Link nicht wieder öffnen.

Die Abläufe in [tools/openocd](tools/openocd) löschen nur einzelne Seiten und zeigen ohne `-c "set GO 1"` lediglich
ihren Plan. Sie sind auf genau einen Knopf und die Größe von Version 0.1.0 zugeschnitten. Für einen anderen Knopf
müssen die Seriennummer in `nrf52-guarded.cfg` und der gelöschte Bereich in `flash-firmware.cfg` angepasst werden.
Danach geht alles per Funk.

## Tests

```
scripts/test-host.sh            # Gesten, Batterie, Einstellungen auf dem PC
scripts/test-bsim.sh            # ganze Firmware gegen ein simuliertes Handy
node --test tests/web/test.mjs  # Webseite gegen einen nachgebauten Knopf
```

## Stand

Version 0.2.0 läuft auf einem echten Knopf mit einem iPhone: Koppeln, Gesten, Wiederverbinden, Einstellungen und
Updates über die Webseite. Noch offen sind ein Test über einen ganzen Tag und die Batterielaufzeit. Andere Handys sind
nicht getestet.

Technische Details, Messungen und bekannte Fallen stehen in [CLAUDE.md](CLAUDE.md).

## Lizenz

[MIT](LICENSE). Der Quellcode von Zephyr und MCUboot ist nicht enthalten. Die fertigen Dateien in `web/einstellungen/firmware/` enthalten
aber Teile von Zephyr ([Apache 2.0](https://github.com/zephyrproject-rtos/zephyr/blob/v4.4.3/LICENSE)) und dessen Modulen. PocketTap ist ein
privates Projekt ohne Verbindung zu Holyiot oder Apple.
