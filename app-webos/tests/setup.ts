// Ce que le navigateur fournit et que Node n'a pas. À importer avant les modules de l'appli.
const kept: { [k: string]: string } = {};
(globalThis as any).window = globalThis;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() {
      return Object.keys(kept).length;
    },
    key: (i: number) => Object.keys(kept)[i],
    getItem: (k: string) => (k in kept ? kept[k] : null),
    setItem: (k: string, v: string) => void (kept[k] = v),
    removeItem: (k: string) => void delete kept[k],
  },
});
// L'appli se surveille par des minuteries sans fin : elles ne doivent pas garder Node ouvert après le dernier test.
const every = globalThis.setInterval;
(globalThis as any).setInterval = (...a: Parameters<typeof every>) => every(...a).unref();
const later = globalThis.setTimeout;
(globalThis as any).setTimeout = (run: () => void, ms = 0) => (ms < 10000 ? later(run, ms) : later(run, ms).unref());
