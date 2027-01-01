/* Landingpage: der virtuelle Knopf steuert ein nachgebautes Handy. */
import { Gestures } from "./gestures.js";
import { LOCALE, t } from "./lang.js";
import { Music } from "./music.js";

const $ = (id) => document.getElementById(id);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TRACKS = [
  { title: t("Heimweg", "The Way Home"), artist: t("Kies & Laterne", "Gravel & Lantern"), length: 194 },
  { title: t("Straßenlicht", "Streetlight"), artist: t("Die Umwege", "The Detours"), length: 227 },
  { title: t("Letzter Bus", "Last Bus"), artist: t("Haltestelle Süd", "South Stop"), length: 168 },
];
const music = new Music();
const phone = document.querySelector(".phone");
const tap = $("tap");
let track = 0;
let playing = false;
let position = 42;
let off = false; /* nach 4x, noch einmal 4x schaltet wieder ein */
let maintenance = false; /* nach 5x, der naechste Druck beendet ihn */

/* --- Handy --- */

const minutes = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function showPhone() {
  const { title, artist, length } = TRACKS[track];
  phone.dataset.track = track;
  phone.toggleAttribute("data-playing", playing);
  $("title").textContent = title;
  $("artist").textContent = artist;
  $("length").textContent = minutes(length);
  $("passed").textContent = minutes(position);
  $("position").style.transform = `scaleX(${position / length})`;
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  $("date").textContent = now.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" });
}

function skip(step) {
  track = (track + step + TRACKS.length) % TRACKS.length;
  position = 0;
  phone.querySelector(".cover svg").animate(
    { transform: [`translateX(${step * 60}%)`, "none"], opacity: [0, 1] }, { duration: 260, easing: "ease-out" });
}

function sound() {
  if (playing && $("sound").checked) music.play(track);
  else music.stop();
}

setInterval(() => {
  if (playing && ++position >= TRACKS[track].length) {
    skip(1);
    sound();
  }
  showPhone();
}, 1000);

$("sound").addEventListener("change", sound);

/* --- Was eine Geste bewirkt --- */

/* Eine Sekunde Licht: der Knopf ist aus */
const glow = () => tap.querySelector(".led").animate({ fill: ["#ff6a13", "#ff6a13"] }, 1000);

function act(gesture) {
  const lit = document.querySelector(`[data-gesture="${gesture}"]`);
  lit?.animate({ backgroundColor: ["#d94f00", "transparent"] }, { duration: 1200, easing: "ease-in" });

  if (maintenance) {
    maintenance = false;
    delete tap.dataset.led;
    return t("Wartungsmodus beendet. Jetzt steuert der Knopf wieder Musik.", "Maintenance mode ended. The button controls music again.");
  }
  if (gesture === 5) {
    off = false;
    maintenance = true;
    tap.dataset.led = "maintenance";
    return t("5× startet den Wartungsmodus. So stellst du den echten Knopf am PC ein.",
      "5× starts maintenance mode. That’s how you set up the real one on a PC.");
  }
  if (gesture === 4) {
    off = !off;
    if (off) glow();
    else tap.querySelector(".led").animate({ fill: ["#ff6a13", "#c9c5b8"] }, { duration: 180, iterations: 4, easing: "steps(2, jump-none)" });
    return off ? t("4× schaltet ihn aus. Musik steuert er erst nach erneut 4×.", "4× switches it off. Press 4× again to control music.")
      : t("4× schaltet ihn wieder ein.", "4× switches it back on.");
  }
  if (off) {
    if (gesture !== "long") glow();
    return t("Der Knopf ist aus. 4× schaltet ihn wieder ein.", "The button is off. 4× switches it back on.");
  }
  if (gesture === "long") return t("Gehalten: ab Werk passiert nichts. Was es tun soll, legst du selbst fest.",
    "Held: does nothing by default. You decide what it should do.");
  if (gesture === 7) return t("7× löscht die Kopplung. Das Handy müsstest du jetzt neu verbinden.",
    "7× deletes the pairing. You would now have to pair the phone again.");
  if (gesture > 3) return t(`${gesture}× ist nicht belegt. Versuch es mit 1×, 2× oder 3×.`, `${gesture}× does nothing. Try 1×, 2× or 3×.`);

  if (gesture === 1) playing = !playing;
  else skip(gesture === 2 ? 1 : -1);
  const key = phone.querySelector([".play, .pause", ".next", ".prev"][gesture - 1]).parentNode;
  key.animate({ transform: ["scale(0.9)", "none"] }, 250);
  /* Wie beim echten Knopf: die LED blinkt erst, wenn der Druck beim Handy ankam */
  tap.querySelector(".led").animate({ fill: ["#ff6a13", "#ff6a13", "#c9c5b8"] }, 350);
  tap.querySelector(".wave").animate({ transform: ["scale(1)", "scale(1.27)"], opacity: [0.9, 0] }, { duration: 600, easing: "ease-out" });
  showPhone();
  sound();
  const { title } = TRACKS[track];
  if (gesture === 1) return playing ? t(`1× gedrückt: „${title}“ läuft.`, `Pressed 1×: “${title}” is playing.`) : t("1× gedrückt: Pause.", "Pressed 1×: paused.");
  return t(`${gesture}× gedrückt: ${gesture === 2 ? "weiter zu" : "zurück zu"} „${title}“.`,
    `Pressed ${gesture}×: ${gesture === 2 ? "on to" : "back to"} “${title}”.`);
}

const gestures = new Gestures((gesture) => { $("result").textContent = act(gesture); });

/* --- Knopf --- */

function down() {
  tap.toggleAttribute("data-down", true);
  tap.toggleAttribute("data-used", true);
  gestures.down();
}

function up() {
  tap.removeAttribute("data-down");
  gestures.up();
}

function cancel() {
  tap.removeAttribute("data-down");
  gestures.cancel();
}

let demo = 0; /* laufende Vorfuehrung, ein eigener Druck bricht sie ab */

tap.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  demo++;
  tap.setPointerCapture(e.pointerId);
  down();
});
tap.addEventListener("pointerup", up);
tap.addEventListener("pointercancel", cancel);
tap.addEventListener("contextmenu", (e) => e.preventDefault()); /* langes Halten am Handy */
tap.addEventListener("keydown", (e) => {
  if (e.key !== " " && e.key !== "Enter") return;
  e.preventDefault();
  if (e.repeat) return;
  demo++;
  down();
});
tap.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") up(); });
tap.addEventListener("blur", () => { if (tap.hasAttribute("data-down")) cancel(); });
/* Screenreader schicken nur einen Klick, ohne Druecken und Loslassen */
tap.addEventListener("click", (e) => {
  if (e.detail !== 0) return;
  down();
  up();
});

for (const button of document.querySelectorAll("[data-gesture]")) {
  button.addEventListener("click", async () => {
    const mine = ++demo;
    cancel();
    const long = button.dataset.gesture === "long";
    for (let i = 0; i < (long ? 1 : Number(button.dataset.gesture)); i++) {
      if (i > 0) await pause(150);
      if (mine !== demo) return;
      down();
      await pause(long ? 900 : 110);
      if (mine !== demo) return;
      up();
    }
  });
}

showPhone();
