/* Oberflaeche. Alles Technische steht in button.js und protocol.js. */
import { outlook, readings, roughDate } from "./battery.js";
import { Button } from "./button.js";
import { BatteryChart } from "./chart.js";
import { formatTime, Log } from "./log.js";
import { ACTIONS, CLICK_GAP, compareVersions, DEFAULT_PREFS, parseImage } from "./protocol.js";
import { fetchImage, loadReleases, suggestion } from "./releases.js";

const $ = (id) => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };

const GESTURES = [["1× drücken", ""], ["2× drücken", ""], ["3× drücken", ""],
  ["Lang halten", "Ab 0,8 Sekunden, passiert in der Tasche leicht aus Versehen"]];

/*
 * off         nicht verbunden        busy        Update wird hochgeladen
 * connecting  verbindet              done        Update ist drauf, der bestaetigende Druck fehlt
 * on          verbunden              restarting  Knopf startet neu
 * saving      speichert              ready       Knopf ist wieder Fernbedienung
 */
const STATUS = {
  off: "Nicht verbunden", connecting: "Verbinde …", on: "Verbunden", saving: "Speichere …",
  busy: "Update läuft", done: "Update ist drauf", restarting: "Startet neu …", ready: "Fertig",
};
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
  const from = since?.toLocaleDateString("de", { day: "numeric", month: "long" });
  $("outlook").textContent = !since ? "Noch keine Messung"
    : empty ? `Reicht bei diesem Tempo bis etwa ${roughDate(empty)}` : "Noch zu früh für eine Schätzung";
  $("outlook-why").textContent = !since ? "Bei jedem Verbinden kommt ein Punkt dazu."
    : empty ? `Seit dem ${from} ${used} Prozentpunkte verbraucht. Das ist grob geschätzt.`
      : "Dafür braucht es mindestens 7 Tage und 10 Prozentpunkte Verbrauch mit derselben Batterie.";
  chart.show(list);
}

$("log-save").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([log.toCsv()], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: "pockettap-protokoll.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
$("log-clear").addEventListener("click", () => {
  if (!confirm("Das ganze Protokoll löschen? Der Batterieverlauf ist dann auch weg.")) return;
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
    return "Die Verbindung hat nicht geklappt. Blinkt die LED noch? Sonst drücke wieder 5× und versuche es erneut.";
  }
  if (error.name === "SecurityError") return "Der Browser lässt Bluetooth auf dieser Seite nicht zu.";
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
  $("battery").textContent = on ? `${button.battery} %` : "–";
  $("version").textContent = on ? button.version : "–";
  show("connect", !on);
  $("connect").disabled = state === "connecting" || !navigator.bluetooth;
  $("connect").textContent = state === "connecting" ? "Verbinde …" : "Mit Knopf verbinden";
  show("finish", on);
  $("finish").disabled = waiting || state === "busy";
  $("finish").textContent = state === "restarting" ? "Knopf startet neu …"
    : state === "busy" ? "Bitte warten …" : "Fertig, Knopf neu starten";
  $("save").textContent = state === "saving" ? "Speichere …" : "Im Knopf speichern";
  document.querySelector("main").inert = waiting;

  show("intro", state === "off" || state === "connecting");
  show("prefs", on && button.prefs !== null && state !== "busy");
  show("old", on && button.prefs === null && state !== "busy");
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
  };
}

function fillForm(prefs) {
  prefs.actions.forEach((action, i) => { $(`gesture-${i}`).value = action; });
  $("gap").value = prefs.clickGap;
  $("led").checked = prefs.led;
  formChanged();
}

function formChanged() {
  $("gap-text").textContent = `${(Number($("gap").value) / 1000).toLocaleString("de", { minimumFractionDigits: 2 })} s`;
  $("save").disabled = JSON.stringify(readForm()) === JSON.stringify(button?.prefs);
  $("saved").textContent = "";
}

function describe({ actions, clickGap, led }) {
  return ["1×", "2×", "3×", "lang"].map((name, i) => `${name} ${ACTIONS[actions[i]]}`).join(", ")
    + `, Tempo ${clickGap} ms, LED ${led ? "an" : "aus"}`;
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
    $("saved").textContent = "Gespeichert, gilt nach dem Neustart.";
    note("Einstellungen gespeichert", describe(button.prefs));
    flash();
  } catch (e) {
    note("Speichern gescheitert", e.message);
    if (!button) return; /* getrennt, das meldet connectionLost() */
    setState("on");
    message(`Nicht gespeichert: ${explain(e)}`);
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
    note("Verbunden", `Firmware ${found.version}, Batterie ${found.battery} %`);
    if (found.prefs) fillForm(found.prefs);
    await offerReleases();
    if (!button) return; /* inzwischen getrennt, schon gemeldet */
    message();
    setState("on");
    flash();
    if (!found.confirmed) {
      message("Diese Firmware ist noch nicht bestätigt. Beim nächsten Neustart des Knopfs kommt die alte zurück.");
    }
  } catch (e) {
    /* NotFoundError: Auswahlfenster geschlossen, dann bleibt alles wie es war */
    const closed = e.name === "NotFoundError";
    if (!closed) note("Verbinden gescheitert", e.message);
    setState(closed ? before : "off");
    if (!closed) message(explain(e));
  }
});

/* Unerwartet getrennt. Beim Update und beim Neustart kuemmert sich der jeweilige Ablauf darum. */
function connectionLost(which) {
  if (which !== button || state === "busy" || state === "restarting") return;
  button = null;
  note("Getrennt", "Knopf gedrückt, außer Reichweite oder Zeit abgelaufen");
  setState("off");
  message("Die Verbindung ist beendet. Zum Weitermachen wieder 5× drücken und neu verbinden.");
}

/* Selbst trennen: bis der Browser den Neustart bemerkt, vergehen sonst mehrere Sekunden. */
function letGo(next) {
  const old = button;
  button = null;
  old.disconnect();
  setState(next);
}

$("finish").addEventListener("click", async () => {
  if (!$("save").disabled && button.prefs && !confirm("Die Änderungen sind noch nicht gespeichert. Trotzdem neu starten?")) return;
  setState("restarting");
  try {
    await Promise.all([button.restart(), pause(900)]);
    note("Knopf neu gestartet", "");
    message();
    letGo("ready");
  } catch (e) {
    note("Neustart gescheitert", e.message);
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
    problem = `${e.message} Eine eigene Datei kannst du trotzdem einspielen.`;
  }
  if (!button) return;
  const newer = suggestion(releases, button.version);
  $("suggest-title").textContent = problem
    || (newer ? `Version ${newer.version} ist verfügbar` : "Du hast die neueste Version.");
  $("suggest-notes").textContent = newer?.notes ?? "";
  show("suggest-start", newer !== null);
  $("news").querySelector("a").textContent = newer?.version ?? "";

  $("release").replaceChildren(new Option("Bitte wählen", ""), ...releases.map((release) => {
    const order = compareVersions(release.version, button.version);
    const option = new Option(release.version + (order === 0 ? " (läuft gerade)" : order < 0 ? " (älter)" : " (neuer)"), release.version);
    option.disabled = order === 0;
    return option;
  }));
  $("release").disabled = releases.length === 0;
  $("file").value = "";
  choose(null);
}

let choice = 0; /* nur die juengste Auswahl zaehlt, falls eine fruehere noch laedt */

/* load liefert die gepruefte Datei, text beschreibt sie */
async function choose(load, { label = "", notes = "", warning = "" } = {}) {
  const mine = ++choice;
  image = null;
  show("start", false);
  $("chosen").textContent = load ? "Wird geprüft …" : "";
  $("chosen-notes").textContent = $("chosen-warning").textContent = "";
  if (!load) return;
  try {
    const loaded = await load();
    if (mine !== choice) return;
    image = loaded;
    const older = button && compareVersions(image.version, button.version) < 0;
    $("chosen").textContent = `${label}Version ${image.version}${older ? ", älter als die laufende" : ""}`;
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
  $("percent").textContent = `${Math.floor(share * 100)} %`;
  $("left").textContent = share < 0.03 ? "" : done === total ? "Wird geprüft …"
    : seconds < 60 ? "noch unter einer Minute" : `noch etwa ${Math.ceil(seconds / 60)} Minuten`;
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
    note("Update gestartet", `${from} → ${to}, ${origin}, ${next.data.length} Bytes`);
    await button.update(next, (done, total) => {
      share = done / total;
      progress(done, total, started);
    });
    note("Update hochgeladen", `${from} → ${to} in ${Math.round((performance.now() - started) / 1000)} s, Bestätigung am Knopf fehlt noch`);
    letGo("done");
    flash();
  } catch (e) {
    note("Update gescheitert", `${from} → ${to} bei ${Math.floor(share * 100)} %: ${e.message}`);
    if (button.connected) setState("on");
    else letGo("off");
    message(`${explain(e)} Die bisherige Firmware läuft weiter.`);
  }
}

$("start").addEventListener("click", () => {
  const chosen = image;
  install(async () => chosen, $("release").value ? "von der Webseite" : "eigene Datei");
});
$("suggest-start").addEventListener("click", () => {
  const release = suggestion(releases, button.version);
  install(() => fetchImage(release), "von der Webseite");
});

addEventListener("beforeunload", (e) => { if (state === "busy") e.preventDefault(); });

/* --- Start --- */

showLog();
setState("off");
if (!isSecureContext) {
  message("Bluetooth geht nur über eine sichere Verbindung. Öffne diese Seite mit https:// am Anfang der Adresse.");
} else if (!navigator.bluetooth) {
  message("Dieser Browser kann kein Web Bluetooth. Öffne die Seite in Chrome oder Edge am PC.");
}
