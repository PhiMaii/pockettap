/* Sprache der Seite: steht im lang-Attribut. Beide Texte stehen im Code nebeneinander, damit keiner vergessen wird. */
const english = globalThis.document?.documentElement.lang === "en";

export const t = (de, en) => (english ? en : de);
export const LOCALE = t("de", "en-GB");
export const percent = (n) => t(`${n} %`, `${n}%`);
