export const MOVIX_APP_CHROME_V1 = 'MOVIX_APP_CHROME_V1';

/**
 * Injecté avant le site, sur iOS seulement. Le lecteur Movix l'utilise pour
 * tenir lui-même le plein écran sur iPad (voir
 * `src/utils/playerFullscreenPersistence.ts`) : l'app retire alors sa barre
 * d'outils et sa marge du haut, et cache l'heure et la batterie quand le
 * lecteur cache ses contrôles.
 */
export function buildAppChromeShim(): string {
  return `
(function() {
  'use strict';
  var state = { immersive: false, statusBarHidden: false };
  function send() {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'APP_CHROME_SET',
        capability: '${MOVIX_APP_CHROME_V1}',
        immersive: state.immersive,
        statusBarHidden: state.statusBarHidden
      }));
    }
  }
  window.MovixAppChrome = {
    setImmersive: function(immersive) {
      immersive = immersive === true;
      if (immersive === state.immersive) return;
      state.immersive = immersive;
      if (!immersive) state.statusBarHidden = false;
      send();
    },
    setStatusBarHidden: function(hidden) {
      hidden = hidden === true;
      if (hidden === state.statusBarHidden) return;
      state.statusBarHidden = hidden;
      send();
    }
  };
  window.addEventListener('pagehide', function() {
    if (!state.immersive && !state.statusBarHidden) return;
    state.immersive = false;
    state.statusBarHidden = false;
    send();
  });
})();
true;
`;
}
