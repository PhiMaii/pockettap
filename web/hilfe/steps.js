/*
 * Fragenfolge der Hilfe. Eine Frage hat answers: [Antwort, naechster Schritt], eine Loesung hat todo.
 * Die Tests pruefen, dass jede Antwort weiterfuehrt und nichts im Kreis laeuft.
 */
import { t } from "../lang.js";

const PAIR_AGAIN = [
  t("Tippe am iPhone in den Bluetooth-Einstellungen auf das ⓘ neben PocketTap und dann auf „Dieses Gerät ignorieren“.",
    "On the iPhone, open the Bluetooth settings, tap the ⓘ next to PocketTap, then “Forget This Device”."),
  t("Drücke den Knopf 7× schnell hintereinander. Die LED blinkt siebenmal, er hat das alte Handy vergessen.",
    "Press the button 7× quickly. The LED blinks seven times: it has forgotten the old phone."),
  t("Tippe in der Liste auf „PocketTap“ und auf „Koppeln“.", "Tap “PocketTap” in the list, then “Pair”."),
  t("Drücke den Knopf 1×, sobald die LED schnell blinkt. Dafür hast du 25 Sekunden.",
    "Press the button once when the LED starts blinking fast. You have 25 seconds."),
];

export const STEPS = {
  start: {
    title: t("Was klappt nicht?", "What is going wrong?"),
    answers: [
      [t("Das iPhone findet ihn nicht oder koppelt nicht", "The iPhone can’t find it or won’t pair"), "alive"],
      [t("Er ist gekoppelt, aber die Musik reagiert nicht", "It is paired, but the music doesn’t respond"), "connected"],
      [t("Er reagiert anders, als ich drücke", "It doesn’t do what I press"), "gestures"],
      [t("Die Einstellungen am PC finden ihn nicht", "The settings page on my PC can’t find it"), "browser"],
      [t("Ein Update klappt nicht", "An update doesn’t work"), "update"],
    ],
  },

  /* --- Koppeln --- */
  alive: {
    title: t("Drücke ihn 5× schnell hintereinander. Blinkt die LED danach alle 3 Sekunden zweimal?",
      "Press it 5× quickly. Does the LED then blink twice every 3 seconds?"),
    hint: t("So siehst du, ob Batterie und Firmware in Ordnung sind.", "This tells you whether battery and firmware are fine."),
    answers: [[t("Ja", "Yes"), "listed"], [t("Nein, sie bleibt dunkel", "No, it stays dark"), "dead"]],
  },
  listed: {
    title: t("Drücke jetzt 1× und warte etwa 15 Sekunden. Steht „PocketTap“ am iPhone unter Einstellungen > Bluetooth?",
      "Now press once and wait about 15 seconds. Is “PocketTap” listed on the iPhone under Settings > Bluetooth?"),
    hint: t("Der eine Druck beendet den Wartungsmodus.", "That single press ends maintenance mode."),
    answers: [
      [t("Ja, unter „Meine Geräte“", "Yes, under “My Devices”"), "connected"],
      [t("Ja, unter „Andere Geräte“", "Yes, under “Other Devices”"), "tapping"],
      [t("Nein", "No"), "invisible"],
    ],
  },
  tapping: {
    title: t("Tippe auf „PocketTap“. Was passiert?", "Tap “PocketTap”. What happens?"),
    answers: [
      [t("Ein Fenster fragt, ob ich koppeln will", "A window asks whether I want to pair"), "approve"],
      [t("Eine Fehlermeldung oder gar nichts", "An error message, or nothing at all"), "again"],
    ],
  },
  dead: {
    title: t("Wahrscheinlich ist die Batterie leer", "The battery is probably empty"),
    todo: [
      t("Nimm die Batterie heraus und warte 10 Sekunden.", "Take the battery out and wait 10 seconds."),
      t("Setze eine neue CR2032 ein und achte auf Plus und Minus.", "Insert a new CR2032 and mind plus and minus."),
      t("Drücke noch einmal 5×, mit höchstens einer Drittelsekunde Pause zwischen den Drücken.",
        "Press 5× again, with no more than a third of a second between presses."),
    ],
  },
  approve: {
    title: t("Bestätige die Kopplung am Knopf", "Confirm the pairing on the button"),
    todo: [
      t("Tippe auf „Koppeln“. Die LED blinkt jetzt schnell.", "Tap “Pair”. The LED now blinks fast."),
      t("Drücke den Knopf innerhalb von 25 Sekunden 1×. Ohne diesen Druck vergisst er das Handy wieder.",
        "Press the button once within 25 seconds. Without that press it forgets the phone again."),
      t("War es zu spät? Dann tippe am iPhone auf ⓘ und „Dieses Gerät ignorieren“ und koppele neu.",
        "Too late? Tap ⓘ and “Forget This Device” on the iPhone, then pair again."),
    ],
  },
  again: { title: t("Kopple ihn neu", "Pair it again"), todo: PAIR_AGAIN },
  invisible: {
    title: t("Mach ihn wieder sichtbar", "Make it visible again"),
    todo: [
      t("Halte den Knopf direkt neben das iPhone.", "Hold the button right next to the iPhone."),
      t("Ist er mit einem anderen Handy gekoppelt? Schalte dort Bluetooth aus, denn verbunden ist er für andere unsichtbar.",
        "Is it paired with another phone? Turn Bluetooth off there, because it is invisible to others while connected."),
      t("Drücke 1×. Leuchtet die LED eine Sekunde, ist er ausgeschaltet: 4× schaltet ihn ein.",
        "Press once. If the LED glows for a second, it is switched off: press 4× to switch it on."),
      t("Schalte Bluetooth am iPhone aus und wieder ein und warte 10 Sekunden.",
        "Turn Bluetooth on the iPhone off and on again and wait 10 seconds."),
    ],
  },

  /* --- Musik --- */
  connected: {
    title: t("Steht in den Bluetooth-Einstellungen neben PocketTap „Verbunden“?",
      "Do the Bluetooth settings say “Connected” next to PocketTap?"),
    answers: [[t("Ja", "Yes"), "pressed"], [t("Nein", "No"), "apart"]],
  },
  pressed: {
    title: t("Starte am iPhone ein Lied und drücke 1×. Was macht die LED?", "Start a song on the iPhone and press once. What does the LED do?"),
    answers: [
      [t("Sie blinkt einmal kurz", "It blinks once, briefly"), "arrived"],
      [t("Sie blinkt schnell weiter", "It keeps blinking fast"), "waiting"],
      [t("Nichts", "Nothing"), "silent"],
    ],
  },
  apart: {
    title: t("Drücke 1×. Was macht die LED?", "Press once. What does the LED do?"),
    answers: [
      [t("Sie leuchtet etwa eine Sekunde", "It glows for about a second"), "off"],
      [t("Sie blinkt nach ein paar Sekunden kurz", "It blinks briefly after a few seconds"), "woken"],
      [t("Nichts", "Nothing"), "reconnect"],
    ],
  },
  arrived: {
    title: t("Der Druck kommt am iPhone an", "The press reaches the iPhone"),
    todo: [
      t("Starte die Musik einmal direkt in der App. Das iPhone steuert immer die App, die zuletzt lief.",
        "Start the music once in the app itself. The iPhone always controls the app that played last."),
      t("Drücke dann 1× für Pause.", "Then press once to pause."),
      t("Passiert das Falsche? Dann schau in den Einstellungen nach, welche Aktion auf der Geste liegt.",
        "Wrong thing happening? Check the settings to see which action the gesture has."),
    ],
  },
  waiting: {
    title: t("Er wartet auf deine Bestätigung", "It is waiting for your confirmation"),
    todo: [
      t("Drücke den Knopf 1×, solange die LED schnell blinkt. Erst dann gilt die Kopplung.",
        "Press the button once while the LED is blinking fast. Only then does the pairing count."),
      t("Hat sie schon aufgehört? Dann tippe am iPhone auf ⓘ und „Dieses Gerät ignorieren“ und koppele neu.",
        "Has it already stopped? Tap ⓘ and “Forget This Device” on the iPhone, then pair again."),
    ],
  },
  silent: {
    title: t("Prüfe die Einstellungen, dann kopple neu", "Check the settings, then pair again"),
    todo: [
      t("Steht in den Einstellungen 1× auf „Nichts“ oder ist die LED ausgeschaltet? Dann bleibt sie dunkel.",
        "In the settings, is 1× set to “Nothing” or the LED switched off? Then it stays dark."),
      ...PAIR_AGAIN,
    ],
  },
  off: {
    title: t("Er ist ausgeschaltet", "It is switched off"),
    todo: [
      t("Drücke 4× schnell hintereinander. Die LED blinkt viermal.", "Press 4× quickly. The LED blinks four times."),
      t("Warte ein paar Sekunden, bis am iPhone „Verbunden“ steht.", "Wait a few seconds until the iPhone says “Connected”."),
    ],
  },
  woken: {
    title: t("Alles in Ordnung, er hat sich neu verbunden", "All fine, it has reconnected"),
    todo: [
      t("War das iPhone außer Reichweite oder schlief der Knopf, braucht der erste Druck ein paar Sekunden.",
        "If the iPhone was out of range or the button was asleep, the first press takes a few seconds."),
      t("Schläft er dir zu oft ein? Stelle in den Einstellungen Auto-Sleep länger oder auf „Nie“.",
        "Does it fall asleep too often? Set Auto-sleep to a longer time or to “Never” in the settings."),
    ],
  },
  reconnect: {
    title: t("Hilf ihm beim Verbinden", "Help it reconnect"),
    todo: [
      t("Schalte Bluetooth am iPhone aus und wieder ein.", "Turn Bluetooth on the iPhone off and on again."),
      t("Drücke 1× und warte 10 Sekunden.", "Press once and wait 10 seconds."),
      t("Steht immer noch nicht „Verbunden“ da? Nimm die Batterie 10 Sekunden heraus.",
        "Still not “Connected”? Take the battery out for 10 seconds."),
      t("Hilft auch das nicht, ignoriere ihn am iPhone (ⓘ), drücke 7× und kopple neu.",
        "If that doesn’t help either, forget it on the iPhone (ⓘ), press 7× and pair again."),
    ],
  },

  /* --- Gesten --- */
  gestures: {
    title: t("Was genau passiert?", "What exactly happens?"),
    answers: [
      [t("2× oder 3× zählt als mehrere einzelne Drücke", "2× or 3× counts as separate single presses"), "tempo"],
      [t("Er löst in der Tasche von selbst aus", "It goes off by itself in my pocket"), "pocket"],
      [t("Die Musik reagiert verzögert", "The music responds late"), "late"],
    ],
  },
  tempo: {
    title: t("Gib dir mehr Zeit zwischen den Drücken", "Give yourself more time between presses"),
    todo: [
      t("Drücke 5× und verbinde den Knopf mit den Einstellungen am PC.", "Press 5× and connect the button to the settings page on your PC."),
      t("Stelle „Klick-Tempo“ höher, zum Beispiel auf 0,5 Sekunden, und speichere.", "Raise “Click speed”, to 0.5 seconds for example, and save."),
      t("Starte den Knopf neu, erst dann gilt es.", "Restart the button for it to take effect."),
    ],
  },
  pocket: {
    title: t("Schalte ihn aus, wenn du ihn nicht brauchst", "Switch it off when you don’t need it"),
    todo: [
      t("4× schaltet ihn aus, wieder 4× schaltet ihn ein. Das geht ab Firmware 0.3.0.",
        "4× switches it off, 4× again switches it on. This needs firmware 0.3.0 or newer."),
      t("Lass „Lang halten“ in den Einstellungen auf „Nichts“, denn das passiert in der Tasche am leichtesten.",
        "Leave “Hold” set to “Nothing” in the settings, as that happens most easily in a pocket."),
    ],
  },
  late: {
    title: t("Eine kurze Pause ist normal", "A short delay is normal"),
    todo: [
      t("Nach jedem Druck wartet er, ob noch einer folgt. Ein kürzeres Klick-Tempo in den Einstellungen verkürzt das.",
        "After each press it waits to see whether another follows. A shorter click speed in the settings reduces this."),
      t("Dauert es ein paar Sekunden, war er nicht verbunden und musste erst das iPhone finden.",
        "If it takes a few seconds, it wasn’t connected and had to find the iPhone first."),
    ],
  },

  /* --- Einstellungen am PC --- */
  browser: {
    title: t("Womit öffnest du die Einstellungen?", "How do you open the settings page?"),
    answers: [
      [t("Chrome oder Edge am PC", "Chrome or Edge on a PC"), "blinking"],
      [t("Ein anderer Browser oder das Handy", "Another browser, or the phone"), "unsupported"],
    ],
  },
  blinking: {
    title: t("Drücke ihn 5× schnell hintereinander. Blinkt die LED danach alle 3 Sekunden zweimal?",
      "Press it 5× quickly. Does the LED then blink twice every 3 seconds?"),
    answers: [[t("Ja", "Yes"), "picker"], [t("Nein, sie bleibt dunkel", "No, it stays dark"), "dead"]],
  },
  picker: {
    title: t("Klicke auf „Mit Knopf verbinden“. Steht „PocketTap Wartung“ im Auswahlfenster?",
      "Click “Connect to button”. Is “PocketTap Wartung” in the list that opens?"),
    hint: t("So heißt der Knopf im Wartungsmodus.", "That is the button’s name in maintenance mode, German for “maintenance”."),
    answers: [
      [t("Ja, aber das Verbinden scheitert", "Yes, but connecting fails"), "retry"],
      [t("Nein, oder es öffnet sich kein Fenster", "No, or no window opens"), "radio"],
    ],
  },
  unsupported: {
    title: t("Nimm Chrome oder Edge am PC", "Use Chrome or Edge on a PC"),
    todo: [
      t("Firefox und Safari können keine Bluetooth-Geräte ansprechen, auch Chrome am iPhone nicht.",
        "Firefox and Safari can’t talk to Bluetooth devices, and neither can Chrome on the iPhone."),
      t("Der PC braucht Bluetooth. Einen USB-Stick dafür gibt es günstig.", "The PC needs Bluetooth. A USB adapter is inexpensive."),
    ],
  },
  retry: {
    title: t("Fang mit dem Verbinden neu an", "Start the connection over"),
    todo: [
      t("Drücke 1×, um den Wartungsmodus zu beenden, warte 5 Sekunden und drücke wieder 5×.",
        "Press once to end maintenance mode, wait 5 seconds, then press 5× again."),
      t("Lade die Seite neu und schließe andere Tabs mit den Einstellungen.", "Reload the page and close other tabs showing the settings."),
      t("Schalte Bluetooth am PC aus und wieder ein und verbinde dich erneut.", "Turn Bluetooth on the PC off and on, then connect again."),
    ],
  },
  radio: {
    title: t("Prüfe Bluetooth am PC", "Check Bluetooth on the PC"),
    todo: [
      t("Ist Bluetooth am PC eingeschaltet?", "Is Bluetooth switched on?"),
      t("Lege den Knopf direkt neben den PC.", "Put the button right next to the PC."),
      t("Blinkt die LED noch? Nach 5 Minuten endet der Wartungsmodus, dann drücke wieder 5×.",
        "Is the LED still blinking? Maintenance mode ends after 5 minutes, so press 5× again if needed."),
      t("Fragt der Browser nach Bluetooth, erlaube es für diese Seite.", "If the browser asks about Bluetooth, allow it for this page."),
    ],
  },

  /* --- Update --- */
  update: {
    title: t("Was ist passiert?", "What happened?"),
    answers: [
      [t("Das Hochladen bricht ab", "The upload stops"), "upload"],
      [t("Danach läuft wieder die alte Version", "The old version is back afterwards"), "rollback"],
      [t("Die Datei oder der Knopf lehnt ab", "The file or the button is rejected"), "refused"],
    ],
  },
  upload: {
    title: t("Lade noch einmal hoch", "Upload it again"),
    todo: [
      t("Keine Sorge: Die bisherige Firmware läuft weiter.", "Don’t worry: the current firmware keeps running."),
      t("Lege den Knopf direkt neben den PC und lass den Tab im Vordergrund.", "Put the button right next to the PC and keep the tab in front."),
      t("Drücke wieder 5×, verbinde dich und starte das Update neu.", "Press 5× again, connect and restart the update."),
      t("Bricht es immer ab, setze eine frische Batterie ein.", "If it keeps stopping, insert a fresh battery."),
    ],
  },
  rollback: {
    title: t("Der bestätigende Druck hat gefehlt", "The confirming press was missing"),
    todo: [
      t("Spiele das Update noch einmal ein.", "Install the update again."),
      t("Warte danach etwa 15 Sekunden, bis das iPhone verbunden ist.", "Then wait about 15 seconds until the iPhone is connected."),
      t("Starte Musik und drücke eine Geste, die etwas bewirkt, zum Beispiel 1×. Erst das macht die neue Version endgültig.",
        "Start some music and press a gesture that does something, such as 1×. Only that makes the new version permanent."),
    ],
  },
  refused: {
    title: t("Prüfe Datei und laufende Version", "Check the file and the running version"),
    todo: [
      t("Nimm eine Version aus der Liste in den Einstellungen statt einer eigenen Datei.",
        "Pick a version from the list in the settings instead of your own file."),
      t("Heißt es, die Firmware sei noch nicht bestätigt? Starte Musik, drücke 1× und versuche es danach wieder.",
        "Does it say the firmware is not confirmed yet? Start some music, press once, then try again."),
      t("Selbst gebaute Firmware nimmt der Knopf nur an, wenn sie mit demselben Schlüssel signiert ist.",
        "The button only accepts firmware you built yourself if it is signed with the same key."),
    ],
  },

  /* Von jeder Loesung aus erreichbar */
  rest: {
    title: t("Der letzte Versuch", "One last try"),
    todo: [
      t("Nimm die Batterie 10 Sekunden heraus. Gespeicherte Einstellungen bleiben erhalten.",
        "Take the battery out for 10 seconds. Saved settings are kept."),
      ...PAIR_AGAIN,
      t("Hilft das nicht, melde das Problem über den Link ganz unten. Schreib dazu, was die LED macht und welche Firmware läuft.",
        "If that doesn’t help, report the problem using the link at the bottom. Mention what the LED does and which firmware is running."),
    ],
  },
};
