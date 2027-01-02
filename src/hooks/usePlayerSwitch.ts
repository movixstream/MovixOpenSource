import { useCallback, useEffect, useState } from 'react';
import { isPlayerSwitchOn, PLAYER_SWITCHES, savePlayerSwitch, type PlayerSwitch } from '../utils/playerSwitches';

/** Réglage du lecteur et la fonction de son bouton, la seule à l'enregistrer. Suit les autres onglets. */
export function usePlayerSwitch(name: PlayerSwitch): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => isPlayerSwitchOn(name));

  useEffect(() => {
    const follow = (event: StorageEvent) => {
      if (event.key === PLAYER_SWITCHES[name]) setOn(isPlayerSwitchOn(name));
    };
    window.addEventListener('storage', follow);
    return () => window.removeEventListener('storage', follow);
  }, [name]);

  const choose = useCallback((next: boolean) => {
    setOn(next);
    savePlayerSwitch(name, next);
  }, [name]);

  return [on, choose];
}
