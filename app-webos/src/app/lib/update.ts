import * as store from './store';

/** `app-webos/version.json` du dépôt. La télé n'installe rien depuis l'appli : l'avis montre la page à suivre. */
export interface Release {
  versionName: string;
  installUrl: string;
  notes: { fr: string; en: string };
}
const URL_ = 'https://raw.githubusercontent.com/movixstream/MovixOpenSource/main/app-webos/version.json';
/** Comme sur Android TV et Apple TV : au plus une fois par jour. */
const EVERY = 24 * 60 * 60 * 1000;
const CHECKED = 'tv_update_checked';
const IGNORED = 'tv_update_ignored';
const FOUND = 'tv_update';

const parts = (v: string) => v.split('.').map(Number);
export function newer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
/** `null` si un champ manque ou si l'adresse n'est pas une page de github.com. */
export function parse(m: any): Release | null {
  const ok = !!m && /^\d+(\.\d+){0,2}$/.test(m.versionName) && /^https:\/\/github\.com\//.test(m.installUrl) && !!m.notes && typeof m.notes.fr === 'string' && typeof m.notes.en === 'string';
  return ok ? m : null;
}
/** Horloge reculée : on revérifie. */
export const due = (last: number, now: number): boolean => !last || now - last >= EVERY || now < last;

/** Version plus récente connue, même mise de côté (Paramètres). */
export function available(): Release | null {
  const m = parse(store.json<any>(FOUND, null));
  return m && newer(m.versionName, __VERSION__) ? m : null;
}
/** Version à annoncer : pas encore mise de côté avec « Plus tard ». */
export function pending(): Release | null {
  const m = available();
  return m && newer(m.versionName, store.get(IGNORED) || '0') ? m : null;
}
export function later(): void {
  const m = available();
  if (m) store.set(IGNORED, m.versionName);
}
/** Échoue si la page ne répond pas ou est illisible ; la prochaine vérification réessaiera. */
export async function check(): Promise<void> {
  const r = await fetch(URL_, { cache: 'no-store' });
  const m = r.ok ? parse(await r.json()) : null;
  if (!m) throw new Error('version.json');
  store.set(CHECKED, String(Date.now()));
  store.setJson(FOUND, m);
}
export const checkIfDue = () => (due(Number(store.get(CHECKED)), Date.now()) ? check().catch(() => {}) : Promise.resolve());
