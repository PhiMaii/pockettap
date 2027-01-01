/* Oberflaeche. Alles Technische steht in button.js und protocol.js. */
import { Button } from "./button.js";
import { ACTIONS, CLICK_GAP, compareVersions, DEFAULT_PREFS, parseImage } from "./protocol.js";

const $ = (id) => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };

const GESTURES = [["1× drücken", ""], ["2× drücken", ""], ["3× drücken", ""],
  ["Lang halten", "Ab 0,8 Sekunden, passiert in der Tasche leicht aus Versehen"]];

let button = null; /* verbundener Knopf */
let image = null;  /* gepruefte Update-Datei */
let uploading = false;
let leaving = false; /* die naechste Trennung ist beabsichtigt */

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

function render() {
  const on = button !== null;
  document.body.dataset.state = uploading ? "busy" : on ? "on" : "off";
  $("status").textContent = uploading ? "Update läuft" : on ? "Verbunden" : "Nicht verbunden";
  show("facts", on);
  show("connect", !on);
  show("finish", on && !uploading);
  show("prefs", on && button.prefs !== null && !uploading);
  show("old", on && button.prefs === null && !uploading);
  show("update", on);
  show("pick", !uploading);
  show("running", uploading);
  if (on) {
    $("battery").textContent = `${button.battery} %`;
    $("version").textContent = button.version;
  }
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

$("prefs").addEventListener("input", formChanged);
$("defaults").addEventListener("click", () => fillForm(DEFAULT_PREFS));
$("prefs").addEventListener("submit", async (event) => {
  event.preventDefault();
  message();
  $("save").disabled = true;
  try {
    await button.savePrefs(readForm());
    $("saved").textContent = "Gespeichert. Gilt, sobald der Knopf neu startet.";
  } catch (e) {
    $("save").disabled = false;
    message(explain(e));
  }
});

/* --- Verbindung --- */

$("connect").addEventListener("click", async () => {
  message();
  show("done", false);
  show("intro", true);
  $("connect").disabled = true;
  $("status").textContent = "Verbinde …";
  try {
    const found = await Button.connect(navigator.bluetooth);
    button = found;
    leaving = false;
    found.addEventListener("disconnect", () => disconnected());
    show("intro", false);
    if (found.prefs) fillForm(found.prefs);
    if (!found.confirmed) {
      message("Diese Firmware ist noch nicht bestätigt. Beim nächsten Neustart des Knopfs kommt die alte zurück.");
    }
    if (!found.connected) disconnected();
  } catch (e) {
    /* NotFoundError: Auswahlfenster geschlossen */
    if (e.name !== "NotFoundError") message(explain(e));
  }
  $("connect").disabled = false;
  render();
});

function disconnected() {
  button = null;
  if (!leaving && !uploading) message("Die Verbindung ist beendet. Zum Weitermachen wieder 5× drücken und neu verbinden.");
  if (!uploading && $("done").hidden) show("intro", true);
  render();
}

$("finish").addEventListener("click", async () => {
  if (!$("save").disabled && button.prefs && !confirm("Die Änderungen sind noch nicht gespeichert. Trotzdem neu starten?")) return;
  leaving = true;
  try {
    await button.restart();
  } catch (e) {
    leaving = false;
    message(explain(e));
  }
});

/* --- Update --- */

async function choose(file) {
  image = null;
  show("start", false);
  if (!file) return;
  try {
    image = await parseImage(new Uint8Array(await file.arrayBuffer()));
    const order = compareVersions(image.version, button?.version ?? image.version);
    $("file-info").textContent = `${file.name}: Version ${image.version}`
      + (order < 0 ? ", älter als die laufende." : order === 0 ? ", gleiche Nummer wie die laufende." : ".");
    show("start", true);
  } catch (e) {
    $("file-info").textContent = e.message;
  }
}

$("file").addEventListener("change", () => choose($("file").files[0]));
/* Daneben fallen gelassen, wuerde der Browser die Datei oeffnen und die Seite verlassen */
for (const type of ["dragover", "drop"]) addEventListener(type, (e) => e.preventDefault());
$("drop").addEventListener("dragover", () => $("drop").classList.add("over"));
$("drop").addEventListener("dragleave", () => $("drop").classList.remove("over"));
$("drop").addEventListener("drop", (e) => {
  $("drop").classList.remove("over");
  choose(e.dataTransfer.files[0]);
});

function progress(done, total, started) {
  const share = done / total;
  const seconds = ((performance.now() - started) / 1000) * (1 / share - 1);
  $("bar").value = share * 100;
  $("percent").textContent = `${Math.floor(share * 100)} %`;
  $("left").textContent = share < 0.03 ? "" : done === total ? "Wird geprüft …"
    : seconds < 60 ? "noch unter einer Minute" : `noch etwa ${Math.ceil(seconds / 60)} Minuten`;
}

$("start").addEventListener("click", async () => {
  message();
  uploading = true;
  render();
  progress(0, 1, performance.now());
  const started = performance.now();
  let failure = null;
  try {
    await button.update(image, (done, total) => progress(done, total, started));
    leaving = true;
  } catch (e) {
    failure = e;
  }
  uploading = false;
  if (failure) {
    message(`${explain(failure)} Die bisherige Firmware läuft weiter.`);
    show("intro", button === null);
  } else {
    /* Der Knopf startet neu. Auf seine Abmeldung warten wir nicht, sie kann Sekunden dauern. */
    button?.disconnect();
    button = null;
    show("intro", false);
    show("done", true);
  }
  render();
});

addEventListener("beforeunload", (e) => { if (uploading) e.preventDefault(); });

/* --- Start --- */

if (!navigator.bluetooth) {
  $("connect").disabled = true;
  message("Dieser Browser kann kein Web Bluetooth. Öffne die Seite in Chrome oder Edge am PC.");
}
render();
