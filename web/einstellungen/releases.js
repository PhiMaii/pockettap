/* Versionen, die auf der Seite liegen: firmware/versions.json und pockettap-X.Y.Z.bin daneben. */
import { t } from "../lang.js";
import { compareVersions, parseImage } from "./protocol.js";

/* Pfade ab diesem Ordner, denn die englische Seite liegt woanders.
   "no-cache": sonst zeigt der Browser noch minutenlang eine alte Liste */
const get = (path) => fetch(new URL(path, import.meta.url), { cache: "no-cache" });

/* Neueste zuerst */
export async function loadReleases(load = get) {
  const answer = await load("firmware/versions.json").catch(() => ({ ok: false }));
  if (!answer.ok) throw new Error(t("Die Versionsliste lässt sich gerade nicht laden.", "The list of versions can’t be loaded right now."));
  return (await answer.json()).sort((a, b) => compareVersions(b.version, a.version))
    .map((r) => ({ version: r.version, date: r.date, notes: t(r.notes, r.notes_en), warning: t(r.warning, r.warning_en) }));
}

/* Die neueste Version, falls sie neuer ist als die laufende, sonst null */
export function suggestion(releases, running) {
  const newest = releases[0];
  return newest && compareVersions(newest.version, running) > 0 ? newest : null;
}

export async function fetchImage(release, load = get) {
  const answer = await load(`firmware/pockettap-${release.version}.bin`).catch(() => ({ ok: false }));
  if (!answer.ok) throw new Error(t(`Version ${release.version} lässt sich gerade nicht herunterladen.`,
    `Version ${release.version} can’t be downloaded right now.`));
  const image = await parseImage(new Uint8Array(await answer.arrayBuffer()));
  if (image.version !== release.version) {
    throw new Error(t(`Falsche Datei: erwartet war Version ${release.version}, geliefert wurde ${image.version}.`,
      `Wrong file: expected version ${release.version}, but got ${image.version}.`));
  }
  return image;
}
