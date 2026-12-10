/**
 * Police de sous-titres importée par l'utilisateur (.otf, .ttf, .woff, .woff2).
 *
 * Le fichier reste sur l'appareil : il est rangé dans IndexedDB (trop lourd
 * pour localStorage) puis déclaré au navigateur avec l'API FontFace, sous un
 * nom fixe que les préférences référencent (`fontFamily: 'custom'`).
 */

export const SUBTITLE_CUSTOM_FONT_FACE_NAME = 'MovixSubtitleCustom';
export const SUBTITLE_CUSTOM_FONT_CHANGED_EVENT = 'movix:subtitle-custom-font-changed';
export const SUBTITLE_CUSTOM_FONT_MAX_BYTES = 15 * 1024 * 1024;
export const SUBTITLE_CUSTOM_FONT_ACCEPT = '.otf,.ttf,.woff,.woff2,font/otf,font/ttf,font/woff,font/woff2';

const FONT_EXTENSIONS = ['otf', 'ttf', 'woff', 'woff2'] as const;
const DB_NAME = 'movix-subtitle-font';
const STORE_NAME = 'fonts';
const RECORD_KEY = 'custom';

export interface CustomSubtitleFontInfo {
  name: string;
}

interface StoredFont {
  name: string;
  data: ArrayBuffer;
  savedAt: number;
}

export type CustomSubtitleFontErrorCode = 'type' | 'size' | 'invalid' | 'unsupported';

export class CustomSubtitleFontError extends Error {
  readonly code: CustomSubtitleFontErrorCode;

  constructor(code: CustomSubtitleFontErrorCode) {
    super(`custom subtitle font: ${code}`);
    this.code = code;
  }
}

/** Nom affiché : le nom du fichier sans son extension. */
export function getCustomFontDisplayName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return (base || fileName).slice(0, 60);
}

export function isAcceptedFontFileName(fileName: string): boolean {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  return (FONT_EXTENSIONS as readonly string[]).includes(extension);
}

const canUseFontFace = () => typeof document !== 'undefined' && typeof FontFace !== 'undefined' && !!document.fonts;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function runStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = action(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? request.error);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

let activeFace: FontFace | null = null;
let activeInfo: CustomSubtitleFontInfo | null = null;
let restorePromise: Promise<CustomSubtitleFontInfo | null> | null = null;

function announce(info: CustomSubtitleFontInfo | null) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SUBTITLE_CUSTOM_FONT_CHANGED_EVENT, { detail: info }));
}

async function registerFace(data: ArrayBuffer): Promise<void> {
  const face = new FontFace(SUBTITLE_CUSTOM_FONT_FACE_NAME, data, { display: 'swap' });
  // `load` refuse un fichier qui n'est pas une vraie police.
  await face.load();
  if (activeFace) document.fonts.delete(activeFace);
  document.fonts.add(face);
  activeFace = face;
}

/** Infos de la police déjà importée, sans la charger. */
export function getActiveCustomSubtitleFont(): CustomSubtitleFontInfo | null {
  return activeInfo;
}

/** Recharge la police enregistrée (une seule fois par page). */
export function restoreCustomSubtitleFont(): Promise<CustomSubtitleFontInfo | null> {
  if (!canUseFontFace()) return Promise.resolve(null);
  restorePromise ??= (async () => {
    try {
      const stored = await runStore<StoredFont | undefined>('readonly', (store) => store.get(RECORD_KEY));
      if (!stored?.data || activeInfo) return activeInfo;
      await registerFace(stored.data);
      activeInfo = { name: stored.name };
      announce(activeInfo);
      return activeInfo;
    } catch {
      return activeInfo;
    }
  })();
  return restorePromise;
}

export async function importCustomSubtitleFont(file: File): Promise<CustomSubtitleFontInfo> {
  if (!canUseFontFace()) throw new CustomSubtitleFontError('unsupported');
  if (!isAcceptedFontFileName(file.name)) throw new CustomSubtitleFontError('type');
  if (file.size > SUBTITLE_CUSTOM_FONT_MAX_BYTES) throw new CustomSubtitleFontError('size');

  const data = await file.arrayBuffer();
  try {
    await registerFace(data);
  } catch {
    throw new CustomSubtitleFontError('invalid');
  }

  const info = { name: getCustomFontDisplayName(file.name) };
  activeInfo = info;
  try {
    const record: StoredFont = { name: info.name, data, savedAt: Date.now() };
    await runStore('readwrite', (store) => store.put(record, RECORD_KEY));
  } catch {
    // Sans IndexedDB (navigation privée…), la police sert jusqu'à la fermeture de la page.
  }
  announce(info);
  return info;
}

export async function removeCustomSubtitleFont(): Promise<void> {
  if (activeFace && canUseFontFace()) document.fonts.delete(activeFace);
  activeFace = null;
  activeInfo = null;
  try {
    await runStore('readwrite', (store) => store.delete(RECORD_KEY));
  } catch {
    // Rien d'enregistré : rien à effacer.
  }
  announce(null);
}
