/**
 * État de l'interface de l'app demandé par la page (iOS) : plein écran du
 * lecteur et barre d'état. Le pont l'écrit, `BrowserScreen` l'applique.
 */
export interface AppChromeState {
  /** Le lecteur tient le plein écran : plus de barre d'outils ni de marge. */
  immersive: boolean;
  /** Cacher l'heure et la batterie. Pris en compte en plein écran seulement. */
  statusBarHidden: boolean;
}

const DEFAULT_STATE: AppChromeState = { immersive: false, statusBarHidden: false };

let current: AppChromeState = DEFAULT_STATE;
const listeners = new Set<(state: AppChromeState) => void>();

export function getAppChromeState(): AppChromeState {
  return current;
}

export function setAppChromeState(next: AppChromeState): void {
  const normalized: AppChromeState = {
    immersive: next.immersive,
    statusBarHidden: next.immersive && next.statusBarHidden,
  };
  if (
    normalized.immersive === current.immersive
    && normalized.statusBarHidden === current.statusBarHidden
  ) {
    return;
  }
  current = normalized;
  listeners.forEach(listener => listener(current));
}

/** Retour à l'interface normale : nouvelle page, page quittée. */
export function resetAppChromeState(): void {
  setAppChromeState(DEFAULT_STATE);
}

export function subscribeAppChrome(
  listener: (state: AppChromeState) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
