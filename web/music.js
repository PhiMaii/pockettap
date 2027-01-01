/* Drei kleine Melodien fuer die Landingpage, im Browser erzeugt statt als Datei geladen. */

/* beat = Sekunden je Schritt. Noten als MIDI-Nummern, 0 = Pause */
const TRACKS = [
  { beat: 0.3, wave: "triangle", melody: [69, 0, 72, 76, 0, 74, 72, 0, 67, 0, 71, 74, 0, 72, 71, 0], bass: [45, 41, 48, 43] },
  { beat: 0.36, wave: "sine", melody: [74, 77, 81, 0, 79, 77, 0, 74, 72, 76, 79, 0, 77, 76, 0, 72], bass: [38, 46, 41, 48] },
  { beat: 0.2, wave: "triangle", melody: [64, 67, 71, 67, 76, 0, 71, 0, 62, 66, 69, 66, 74, 0, 69, 0], bass: [40, 40, 38, 38] },
];
const AHEAD = 0.3;

export class Music {
  #context;
  #gain;
  #timer;
  #track = -1;

  play(track) {
    if (track === this.#track) return;
    this.stop();
    this.#track = track;
    this.#context ??= new AudioContext();
    this.#context.resume();
    this.#gain = this.#context.createGain();
    this.#gain.connect(this.#context.destination);
    let step = 0;
    let time = this.#context.currentTime + 0.05;
    const fill = () => {
      /* Im Hintergrund laeuft der Timer seltener: Verpasstes auslassen statt auf einmal spielen */
      time = Math.max(time, this.#context.currentTime);
      for (; time < this.#context.currentTime + AHEAD; time += TRACKS[track].beat) {
        playStep(this.#context, this.#gain, TRACKS[track], step++, time);
      }
    };
    fill();
    this.#timer = setInterval(fill, 100);
  }

  stop() {
    this.#track = -1;
    clearInterval(this.#timer);
    if (!this.#gain) return;
    /* kurz ausblenden, sonst knackt es */
    const gain = this.#gain;
    gain.gain.setTargetAtTime(0, this.#context.currentTime, 0.03);
    setTimeout(() => gain.disconnect(), 300);
    this.#gain = null;
  }
}

export function playStep(context, target, { beat, wave, melody, bass }, step, time) {
  const note = melody[step % melody.length];
  if (note) pluck(context, target, wave, note, time, beat * 3, 0.16);
  if (step % 4 === 0) pluck(context, target, "sine", bass[(step / 4) % bass.length], time, beat * 4, 0.28);
}

function pluck(context, target, type, note, time, length, volume) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(volume, time + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, time + length);
  const tone = new OscillatorNode(context, { type, frequency: 440 * 2 ** ((note - 69) / 12) });
  tone.connect(gain).connect(target);
  tone.start(time);
  tone.stop(time + length);
}
