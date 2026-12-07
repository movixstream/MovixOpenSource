import { NativeModules, Platform } from 'react-native';

interface SystemBarsNativeModule {
  setImmersive: (immersive: boolean) => void;
}

/**
 * Android : cache ou rend la barre d'état et la barre de navigation pendant
 * le plein écran du lecteur. Un glissement depuis le bord les fait revenir un
 * instant. Sans effet ailleurs, ou si le module natif manque.
 */
export function setSystemBarsImmersive(immersive: boolean): void {
  if (Platform.OS !== 'android') return;
  const module = NativeModules.SystemBars as SystemBarsNativeModule | undefined;
  module?.setImmersive(immersive);
}
