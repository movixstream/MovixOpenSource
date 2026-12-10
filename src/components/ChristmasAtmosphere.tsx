import { lazy, Suspense, useEffect, useLayoutEffect, type ComponentType } from 'react';
import { useLightMode } from '@/context/LightModeContext';
import { CHRISTMAS_THEME_CLASS, useChristmasTheme } from '@/hooks/useChristmasTheme';
import { loadChristmasTheme } from '@/utils/christmasThemeAssets';

const NoDecor = () => null;

// Décor téléchargé à la demande : rien ne part tant que le thème est coupé.
// Un échec réseau laisse simplement le site sans décor, sans faire tomber
// l'application.
const ChristmasDecor = lazy<ComponentType>(async () => {
  try {
    return await import('./christmas/ChristmasDecor');
  } catch {
    return { default: NoDecor };
  }
});

/**
 * Thème Noël : pose la classe qui ouvre l'habillage, le charge et monte le
 * décor plein écran. `suspended` coupe tout sur les lecteurs et le Wrapped.
 * Reste volontairement léger : ce composant est chargé pour tout le monde,
 * thème actif ou non.
 */
export const ChristmasAtmosphere = ({ suspended }: { suspended: boolean }) => {
  const enabled = useChristmasTheme();
  const { isLightMode } = useLightMode();
  const active = enabled && !suspended;

  useLayoutEffect(() => {
    document.documentElement.classList.toggle(CHRISTMAS_THEME_CLASS, active);
  }, [active]);

  useEffect(() => {
    if (enabled) loadChristmasTheme();
  }, [enabled]);

  // Le mode léger garde l'habillage, mais pas le décor : plusieurs couches
  // plein écran coûtent trop cher aux petits appareils.
  if (!active || isLightMode) return null;

  return (
    <Suspense fallback={null}>
      <ChristmasDecor />
    </Suspense>
  );
};
