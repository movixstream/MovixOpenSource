import { useEffect } from 'react';
import { withTitleFirst } from '../utils/continueWatching';
import { writeLocalStorage } from '../utils/browserStorage';

/**
 * Met le titre dans « Reprendre » quand la lecture commence, comme les télés :
 * ouvrir la page ne suffit pas. Un lecteur web ne dit pas s'il joue : son
 * affichage ([webPlayerVisible]) vaut lecture.
 */
export function useEnterResume(
  id: string | null | undefined,
  webPlayerVisible: boolean,
  season?: number,
  episode?: number,
): void {
  useEffect(() => {
    const enter = () => {
      try {
        if (window.localStorage.getItem('settings_disable_history') === 'true') return;
        const next = withTitleFirst(
          window.localStorage.getItem('continueWatching'),
          Number(id),
          season === undefined || episode === undefined ? undefined : { season, episode },
        );
        if (next) writeLocalStorage('continueWatching', next);
      } catch {
        // Un historique indisponible ne doit pas bloquer la lecture.
      }
    };
    if (webPlayerVisible) {
      enter();
      return;
    }
    // `playing` ne remonte pas, mais il descend : une seule écoute pour tous les lecteurs de la page.
    document.addEventListener('playing', enter, { capture: true, once: true });
    return () => document.removeEventListener('playing', enter, { capture: true });
  }, [id, season, episode, webPlayerVisible]);
}
