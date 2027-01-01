/* Oberflaeche. Alles Technische steht in button.js und protocol.js. */
import { LOCALE, percent, t } from "../lang.js";
import { outlook, readings, roughDate } from "./battery.js";
import { Button } from "./button.js";
import { BatteryChart } from "./chart.js";
import { formatTime, Log } from "./log.js";
import { ACTIONS, CLICK_GAP, compareVersions, confirmGesture, DEFAULT_PREFS, parseImage } from "./protocol.js";
import { fetchImage, loadReleases, suggestion } from "./releases.js";

const $ = (id) => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };

const GESTURES = [[t("1× drücken", "Press 1×"), ""], [t("2× drücken", "Press 2×"), ""], [t("3× drücken", "Press 3×"), ""],
  [t("Lang halten", "Hold"), t("Ab 0,8 Sekunden, passiert in der Tasche leicht aus Versehen", "0.8 seconds or more, happens easily by accident in a pocket")]];

/*
 * off         nicht verbunden        busy        Update wird hochgeladen
 * connecting  verbindet              done        Update ist drauf, der bestaetigende Druck fehlt
 * on          verbunden              restarting  Knopf startet neu
 * saving      speichert              ready       Knopf ist wieder Fernbedienung
 */
const STATUS = t({
  off: "Nicht verbunden", connecting: "Verbinde …", on: "Verbunden", saving: "Speichere …",
  busy: "Update läuft", done: "Update ist drauf", restarting: "Startet neu …", ready: "Fertig",
}, {
  off: "Not connected", connecting: "Connecting …", on: "Connected", saving: "Saving …",
  busy: "Updating", done: "Update installed", restarting: "Restarting …", ready: "Done",
});
/* Welche Inhalte rechts stehen. Wechselt das, blendet die Seite ueber. */
const VIEW = {
  off: "intro", connecting: "intro", on: "settings", saving: "settings", restarting: "settings",
  busy: "busy", done: "done", ready: "ready",
};
let state = "off";
let button = null; /* verbundener Knopf */
let image = null;  /* gepruefte Datei unter "Andere Version" */
let releases = []; /* Versionen auf dieser Seite, neueste zuerst */

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* --- Protokoll --- */

const log = new Log((() => {
  try {
    return localStorage;
  } catch {
    return null; /* im Browser gesperrt */
  }
})());

function note(event, details) {
  log.add(event, details);
  showLog();
}

function showLog() {
  $("log-rows").replaceChildren(...log.entries.map((entry) => {
    const row = document.createElement("tr");
    for (const text of [formatTime(entry.time), entry.event, entry.details]) {
      row.append(Object.assign(document.createElement("td"), { textContent: text }));
    }
    return row;
  }));
  $("log-save").disabled = $("log-clear").disabled = log.entries.length === 0;
  showHistory();
}

const chart = new BatteryChart($("chart"));

function showHistory() {
  const list = readings(log.entries);
  const { since, used, empty } = outlook(list);
  const from = since?.toLocaleDateString(LOCALE, { day: "numeric", month: "long" });
  $("outlook").textContent = !since ? t("Noch keine Messung", "No reading yet")
    : empty ? t(`Reicht bei diesem Tempo bis etwa ${roughDate(empty)}`, `At this rate it lasts until about ${roughDate(empty)}`)
      : t("Noch zu früh für eine Schätzung", "Too early for an estimate");
  $("outlook-why").textContent = !since ? t("Bei jedem Verbinden kommt ein Punkt dazu.", "Every connection adds a point.")
    : empty ? t(`Seit dem ${from} ${used} Prozentpunkte verbraucht. Das ist grob geschätzt.`, `${used} percentage points used since ${from}. This is a rough estimate.`)
      : t("Dafür braucht es mindestens 7 Tage und 10 Prozentpunkte Verbrauch mit derselben Batterie.",
        "It takes at least 7 days and 10 percentage points of use on the same battery.");
  chart.show(list);
}

$("log-save").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([log.toCsv()], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: t("pockettap-protokoll.csv", "pockettap-log.csv") }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
$("log-clear").addEventListener("click", () => {
  if (!confirm(t("Das ganze Protokoll löschen? Der Batterieverlauf ist dann auch weg.", "Delete the whole log? This also removes the battery history."))) return;
  log.clear();
  showLog();
});

/* --- Anzeige --- */

function message(text) {
  $("message").textContent = text ?? "";
  show("message", Boolean(text));
  if (text) $("message").scrollIntoView({ block: "center" });
}

function explain(error) {
  if (error.name === "NetworkError") {
    return t("Die Verbindung hat nicht geklappt. Blinkt die LED noch? Sonst drücke wieder 5× und versuche es erneut.",
      "Connecting failed. Is the LED still blinking? If not, press 5× again and retry.");
  }
  if (error.name === "SecurityError") return t("Der Browser lässt Bluetooth auf dieser Seite nicht zu.", "The browser doesn’t allow Bluetooth on this page.");
  return error.message;
}

function setState(next) {
  const otherView = VIEW[next] !== VIEW[state];
  state = next;
  const on = button !== null;
  const waiting = state === "saving" || state === "restarting";
  document.body.dataset.state = state;
  document.body.toggleAttribute("data-ok", state === "ready");
  $("status").textContent = STATUS[state];
  $("battery").textContent = on ? percent(button.battery) : "–";
  $("version").textContent = on ? button.version : "–";
  show("connect", !on);
  $("connect").disabled = state === "connecting" || !navigator.bluetooth;
  $("connect").textContent = state === "connecting" ? STATUS.connecting : t("Mit Knopf verbinden", "Connect to button");
  show("finish", on);
  $("finish").disabled = waiting || state === "busy";
  $("finish").textContent = state === "restarting" ? t("Knopf startet neu …", "Button is restarting …")
    : state === "busy" ? t("Bitte warten …", "Please wait …") : t("Fertig, Knopf neu starten", "Done, restart button");
  $("save").textContent = state === "saving" ? STATUS.saving : t("Im Knopf speichern", "Save to button");
  document.querySelector("main").inert = waiting;

  show("intro", state === "off" || state === "connecting");
  show("prefs", on && button.prefs !== null && state !== "busy");
  show("old", on && button.prefs === null && state !== "busy");
  show("sleep-row", on && compareVersions(button.version, "0.4.0") >= 0);
  show("fixed-off", on && compareVersions(button.version, "0.3.0") >= 0);
  show("update", on);
  show("pick", state !== "busy");
  show("running", state === "busy");
  show("news", state === "on" && suggestion(releases, button.version) !== null);
  show("done", state === "done");
  show("ready", state === "ready");

  if (otherView) {
    scrollTo(0, 0);
    document.querySelector("main").animate({ opacity: [0, 1] }, 250);
  }
}

/* Haken im Bild fuer einen Moment: das hat geklappt. */
let flashTimer;
function flash() {
  clearTimeout(flashTimer);
  document.body.toggleAttribute("data-ok", true);
  flashTimer = setTimeout(() => document.body.toggleAttribute("data-ok", state === "ready"), 1800);
}

/* --- Einstellungen --- */

GESTURES.forEach(([name, hint], i) => {
  const row = document.createElement("div");
  row.className = "row";
  const label = document.createElement("label");
  label.htmlFor = `gesture-${i}`;
  label.textContent = name;
  if (hint) label.append(Object.assign(document.createElement("small"), { textContent: hint }));
  const select = Object.assign(document.createElement("select"), { id: `gesture-${i}` });
  select.append(...ACTIONS.map((action, value) => new Option(action, value)));
  row.append(label, select);
  $("gestures").append(row);
});
Object.assign($("gap"), CLICK_GAP);

function readForm() {
  return {
    actions: GESTURES.map((_, i) => Number($(`gesture-${i}`).value)),
    clickGap: Number($("gap").value),
    led: $("led").checked,
    sleep: Number($("sleep").value),
  };
}

function fillForm(prefs) {
  prefs.actions.forEach((action, i) => { $(`gesture-${i}`).value = action; });
  $("gap").value = prefs.clickGap;
  $("led").checked = prefs.led;
  $("sleep").value = prefs.sleep;
  formChanged();
}

function formChanged() {
  $("gap-text").textContent = `${(Number($("gap").value) / 1000).toLocaleString(LOCALE, { minimumFractionDigits: 2 })} s`;
  $("save").disabled = JSON.stringify(readForm()) === JSON.stringify(button?.prefs);
  $("saved").textContent = "";
}

function describe({ actions, clickGap, led, sleep }) {
  return ["1×", "2×", "3×", t("lang", "hold")].map((name, i) => `${name} ${ACTIONS[actions[i]]}`).join(", ")
    + t(`, Tempo ${clickGap} ms, LED ${led ? "an" : "aus"}, Auto-Sleep ${sleep ? `${sleep} h` : "nie"}`,
      `, click speed ${clickGap} ms, LED ${led ? "on" : "off"}, Auto-sleep ${sleep ? `${sleep} h` : "never"}`);
}

$("prefs").addEventListener("input", formChanged);
$("defaults").addEventListener("click", () => fillForm(DEFAULT_PREFS));
$("prefs").addEventListener("submit", async (event) => {
  event.preventDefault();
  setState("saving");
  try {
    /* Kurz warten, sonst flackert die Anzeige nur */
    await Promise.all([button.savePrefs(readForm()), pause(500)]);
    message(); /* erst jetzt: verschwaende eine alte Meldung sofort, ruckte die Seite zweimal */
    setState("on");
    formChanged();
    $("saved").textContent = t("Gespeichert, gilt nach dem Neustart.", "Saved, takes effect after the restart.");
    note(t("Einstellungen gespeichert", "Settings saved"), describe(button.prefs));
    flash();
  } catch (e) {
    note(t("Speichern gescheitert", "Saving failed"), e.message);
    if (!button) return; /* getrennt, das meldet connectionLost() */
    setState("on");
    message(t(`Nicht gespeichert: ${explain(e)}`, `Not saved: ${explain(e)}`));
  }
});

/* --- Verbindung --- */

$("connect").addEventListener("click", async () => {
  const before = state;
  setState("connecting");
  try {
    const found = await Button.connect(navigator.bluetooth);
    found.addEventListener("disconnect", () => connectionLost(found));
    button = found;
    /* Daraus entsteht der Batterieverlauf, siehe readings() */
    note(STATUS.on, t(`Firmware ${found.version}, Batterie ${found.battery} %`, `Firmware ${found.version}, battery ${found.battery}%`));
    if (found.prefs) fillForm(found.prefs);
    await offerReleases();
    if (!button) return; /* inzwischen getrennt, schon gemeldet */
    message();
    setState("on");
    flash();
    if (!found.confirmed) {
      message(t("Diese Firmware ist noch nicht bestätigt. Beim nächsten Neustart des Knopfs kommt die alte zurück.",
        "This firmware is not confirmed yet. The old one returns the next time the button restarts."));
    }
  } catch (e) {
    /* NotFoundError: Auswahlfenster geschlossen, dann bleibt alles wie es war */
    const closed = e.name === "NotFoundError";
    if (!closed) note(t("Verbinden gescheitert", "Connecting failed"), e.message);
    setState(closed ? before : "off");
    if (!closed) message(explain(e));
  }
});

/* Unerwartet getrennt. Beim Update und beim Neustart kuemmert sich der jeweilige Ablauf darum. */
function connectionLost(which) {
  if (which !== button || state === "busy" || state === "restarting") return;
  button = null;
  note(t("Getrennt", "Disconnected"), t("Knopf gedrückt, außer Reichweite oder Zeit abgelaufen", "Button pressed, out of range or timed out"));
  setState("off");
  message(t("Die Verbindung ist beendet. Zum Weitermachen wieder 5× drücken und neu verbinden.",
    "The connection has ended. To continue, press 5× again and reconnect."));
}

/* Selbst trennen: bis der Browser den Neustart bemerkt, vergehen sonst mehrere Sekunden. */
function letGo(next) {
  const old = button;
  button = null;
  old.disconnect();
  setState(next);
}

$("finish").addEventListener("click", async () => {
  if (!$("save").disabled && button.prefs && !confirm(t("Die Änderungen sind noch nicht gespeichert. Trotzdem neu starten?",
    "Your changes are not saved yet. Restart anyway?"))) return;
  setState("restarting");
  try {
    await Promise.all([button.restart(), pause(900)]);
    note(t("Knopf neu gestartet", "Button restarted"), "");
    message();
    letGo("ready");
  } catch (e) {
    note(t("Neustart gescheitert", "Restart failed"), e.message);
    if (button.connected) setState("on");
    else letGo("off");
    message(explain(e));
  }
});

/* --- Update --- */

/* Nach jedem Verbinden: was gibt es auf der Seite, und was davon ist neuer? */
async function offerReleases() {
  let problem = "";
  try {
    releases = await loadReleases();
  } catch (e) {
    releases = [];
    problem = t(`${e.message} Eine eigene Datei kannst du trotzdem einspielen.`, `${e.message} You can still install your own file.`);
  }
  if (!button) return;
  const newer = suggestion(releases, button.version);
  $("suggest-title").textContent = problem
    || (newer ? t(`Version ${newer.version} ist verfügbar`, `Version ${newer.version} is available`)
      : t("Du hast die neueste Version.", "You have the latest version."));
  $("suggest-notes").textContent = newer?.notes ?? "";
  show("suggest-start", newer !== null);
  $("news").querySelector("a").textContent = newer?.version ?? "";

  $("release").replaceChildren(new Option(t("Bitte wählen", "Please choose"), ""), ...releases.map((release) => {
    const order = compareVersions(release.version, button.version);
    const hint = order === 0 ? t("läuft gerade", "running now") : order < 0 ? t("älter", "older") : t("neuer", "newer");
    const option = new Option(`${release.version} (${hint})`, release.version);
    option.disabled = order === 0;
    return option;
  }));
  $("release").disabled = releases.length === 0;
  $("file").value = "";
  choose(null);
}

const CHECKING = t("Wird geprüft …", "Checking …");
let choice = 0; /* nur die juengste Auswahl zaehlt, falls eine fruehere noch laedt */

/* load liefert die gepruefte Datei, text beschreibt sie */
async function choose(load, { label = "", notes = "", warning = "" } = {}) {
  const mine = ++choice;
  image = null;
  show("start", false);
  $("chosen").textContent = load ? CHECKING : "";
  $("chosen-notes").textContent = $("chosen-warning").textContent = "";
  if (!load) return;
  try {
    const loaded = await load();
    if (mine !== choice) return;
    image = loaded;
    const older = button && compareVersions(image.version, button.version) < 0;
    $("chosen").textContent = `${label}Version ${image.version}${older ? t(", älter als die laufende", ", older than the running one") : ""}`;
    $("chosen-notes").textContent = notes;
    $("chosen-warning").textContent = warning;
    show("start", true);
  } catch (e) {
    if (mine === choice) $("chosen").textContent = e.message;
  }
}

const chooseFile = (file) => {
  $("release").value = "";
  choose(file && (async () => parseImage(new Uint8Array(await file.arrayBuffer()))), { label: `${file?.name}: ` });
};

$("release").addEventListener("change", () => {
  $("file").value = "";
  const release = releases.find((r) => r.version === $("release").value);
  choose(release && (() => fetchImage(release)), release);
});
$("file").addEventListener("change", () => chooseFile($("file").files[0]));
/* Daneben fallen gelassen, wuerde der Browser die Datei oeffnen und die Seite verlassen */
for (const type of ["dragover", "drop"]) addEventListener(type, (e) => e.preventDefault());
$("drop").addEventListener("dragover", () => $("drop").classList.add("over"));
$("drop").addEventListener("dragleave", () => $("drop").classList.remove("over"));
$("drop").addEventListener("drop", (e) => {
  $("drop").classList.remove("over");
  chooseFile(e.dataTransfer.files[0]);
});

function progress(done, total, started) {
  const share = done / total;
  const seconds = ((performance.now() - started) / 1000) * (1 / share - 1);
  $("bar").value = share * 100;
  document.body.style.setProperty("--share", share * 100);
  $("percent").textContent = percent(Math.floor(share * 100));
  $("left").textContent = share < 0.03 ? "" : done === total ? CHECKING
    : seconds < 60 ? t("noch unter einer Minute", "less than a minute left")
      : t(`noch etwa ${Math.ceil(seconds / 60)} Minuten`, `about ${Math.ceil(seconds / 60)} minutes left`);
}

async function install(load, origin) {
  const from = button.version;
  const started = performance.now();
  let share = 0;
  let to = "?";
  message();
  setState("busy");
  progress(0, 1, started);
  try {
    const next = await load();
    to = next.version;
    note(t("Update gestartet", "Update started"), `${from} → ${to}, ${origin}, ${next.data.length} bytes`);
    await button.update(next, (done, total) => {
      share = done / total;
      progress(done, total, started);
    });
    note(t("Update hochgeladen", "Update uploaded"), `${from} → ${to}, ${Math.round((performance.now() - started) / 1000)} s, `
      + t("Bestätigung am Knopf fehlt noch", "not yet confirmed on the button"));
    const { prefs } = button;
    letGo("done");
    countDown(prefs, to);
    flash();
  } catch (e) {
    note(t("Update gescheitert", "Update failed"), `${from} → ${to}, ${percent(Math.floor(share * 100))}: ${e.message}`);
    if (button.connected) setState("on");
    else letGo("off");
    message(`${explain(e)} ${t("Die bisherige Firmware läuft weiter.", "The previous firmware keeps running.")}`);
  }
}

/*
 * Nach dem Update startet der Knopf neu und verbindet sich mit dem Handy. Dann fehlt noch ein Druck. Ob er ankam,
 * erfaehrt die Seite nicht, denn sie ist getrennt. Die LED zeigt es: sie blinkt genau dann, wenn die Firmware bestaetigt ist.
 */
const RECONNECT = 15; /* Sekunden */
let countdown;

function countDown(prefs, version) {
  const gesture = confirmGesture(prefs, version);
  const press = gesture === 3 ? t("lang halten", "hold the button") : t(`${gesture + 1}× drücken`, `press ${gesture + 1}×`);
  const end = performance.now() + RECONNECT * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - performance.now()) / 1000));
    const now = left === 0;
    document.body.toggleAttribute("data-press", now);
    document.body.style.setProperty("--wait", ((RECONNECT - left) / RECONNECT) * 100);
    $("done-title").textContent = now ? t(`Jetzt ${press}`, `Now ${press}`) : t(`Gleich noch ${press}`, `Get ready to ${press}`);
    $("seconds").textContent = now ? (gesture === 3 ? "●" : `${gesture + 1}×`) : left;
    $("done-text").textContent = !now ? t("Der Knopf verbindet sich gerade mit dem Handy. Spiele dort schon mal Musik ab.",
      "The button is connecting to your phone. Start some music there in the meantime.")
      : prefs?.led === false ? t("Reagiert das Handy, ist das Update endgültig.", "If the phone responds, the update is permanent.")
        : t("Blinkt die LED einmal kurz, ist das Update endgültig.", "If the LED blinks once, the update is permanent.");
    if (now) clearInterval(countdown);
  };
  clearInterval(countdown);
  tick();
  countdown = setInterval(tick, 250);
}

const FROM_SITE = t("von der Webseite", "from the website");

$("start").addEventListener("click", () => {
  const chosen = image;
  install(async () => chosen, $("release").value ? FROM_SITE : t("eigene Datei", "own file"));
});
$("suggest-start").addEventListener("click", () => {
  const release = suggestion(releases, button.version);
  install(() => fetchImage(release), FROM_SITE);
});

addEventListener("beforeunload", (e) => { if (state === "busy") e.preventDefault(); });

/* --- Start --- */

showLog();
setState("off");
if (!isSecureContext) {
  message(t("Bluetooth geht nur über eine sichere Verbindung. Öffne diese Seite mit https:// am Anfang der Adresse.",
    "Bluetooth needs a secure connection. Open this page with https:// at the start of the address."));
} else if (!navigator.bluetooth) {
  message(t("Dieser Browser kann kein Web Bluetooth. Öffne die Seite in Chrome oder Edge am PC.",
    "This browser doesn’t support Web Bluetooth. Open the page in Chrome or Edge on a PC."));
}
