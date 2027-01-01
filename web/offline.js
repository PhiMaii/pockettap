/* Richtet den Offline-Speicher ein (sw.js). Auf localhost nicht: dort wechseln sich Projekte die Adresse ab. */
if (navigator.serviceWorker && location.hostname !== "localhost") {
  navigator.serviceWorker.register(new URL("sw.js", import.meta.url)).catch(() => {
    /* gesperrt, etwa im privaten Fenster: dann eben nur online */
  });
}
