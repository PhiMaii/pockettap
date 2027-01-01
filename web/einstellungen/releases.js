/* Versionen, die auf der Seite liegen: firmware/versions.json und pockettap-X.Y.Z.bin daneben. */
import { compareVersions, parseImage } from "./protocol.js";

/* "no-cache": sonst zeigt der Browser noch minutenlang eine alte Liste */
const get = (path) => fetch(path, { cache: "no-cache" });

/* Neueste zuerst */
export async function loadReleases(load = get) {
  const answer = await load("firmware/versions.json").catch(() => ({ ok: false }));
  if (!answer.ok) throw new Error("Die Versionsliste lässt sich gerade nicht laden.");
  return (await answer.json()).sort((a, b) => compareVersions(b.version, a.version));
}

/* Die neueste Version, falls sie neuer ist als die laufende, sonst null */
export function suggestion(releases, running) {
  const newest = releases[0];
  return newest && compareVersions(newest.version, running) > 0 ? newest : null;
}

export async function fetchImage(release, load = get) {
  const answer = await load(`firmware/pockettap-${release.version}.bin`).catch(() => ({ ok: false }));
  if (!answer.ok) throw new Error(`Version ${release.version} lässt sich gerade nicht herunterladen.`);
  const image = await parseImage(new Uint8Array(await answer.arrayBuffer()));
  if (image.version !== release.version) {
    throw new Error(`Falsche Datei: erwartet war Version ${release.version}, geliefert wurde ${image.version}.`);
  }
  return image;
}
