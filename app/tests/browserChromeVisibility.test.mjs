import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(relativePath, dependencies) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    require(id) {
      assert.ok(id in dependencies, `Unexpected dependency: ${id}`);
      return dependencies[id];
    },
  });
  return module.exports;
}

function MiniPill() {}

/**
 * Rend BrowserScreen sur iOS et renvoie ce qui est affiché par-dessus la page :
 * la barre du bas (barres affichées) ou le pill (barres masquées).
 */
function renderChrome({ isPad = false, width, height, immersive = false, bars = false }) {
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: callback => callback,
    useEffect() {},
    useMemo: factory => factory(),
    useRef: value => ({ current: value }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  };
  const { default: BrowserScreen } = load('../src/screens/BrowserScreen.tsx', {
    react,
    'react-native': {
      Platform: { OS: 'ios', isPad },
      StyleSheet: { create: styles => styles },
      useWindowDimensions: () => ({ width, height }),
      PlatformColor: name => name,
    },
    'react-native-safe-area-context': {
      useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    },
    '@react-native-async-storage/async-storage': { getItem: async () => null },
    '../components/WebViewBrowser': 'WebViewBrowser',
    '../components/BrowserToolbar': 'BrowserToolbar',
    '../components/ios/IOSBrowserToolbar': 'IOSBrowserToolbar',
    '../components/AppButton': 'AppButton',
    '../components/MiniPill': MiniPill,
    '../components/MirrorErrorScreen': 'MirrorErrorScreen',
    '../services/playbackAwake': { setLocalPlaybackAwake() {} },
    '../services/pictureInPicture': { setPictureInPicturePlaybackActive() {} },
    '../hooks/useBrowserUIPrefs': {
      useBrowserUIPrefs: () => ({ prefs: { showUrlBar: bars, showNavBar: bars } }),
    },
    '../services/appChrome': {
      getAppChromeState: () => ({ immersive, statusBarHidden: false }),
      resetAppChromeState() {},
      subscribeAppChrome: () => () => {},
    },
    '../services/systemBars': { setSystemBarsImmersive() {} },
    '../injection/app-chrome-shim': { APP_EXIT_FULLSCREEN_EVENT: 'movix-app-exit-fullscreen' },
    '../context/AddressContext': {
      useAddress: () => ({
        config: { primaryUrl: 'https://movix.tax', mirrors: [], telegramUrl: '' },
        isLoading: false,
        refresh: async () => {},
      }),
    },
    './SettingsScreen': 'SettingsScreen',
  });

  const contains = (node, type) => {
    if (Array.isArray(node)) return node.some(child => contains(child, type));
    if (!node || typeof node !== 'object') return false;
    return node.type === type || contains(node.children, type);
  };
  const tree = BrowserScreen();
  return { pill: contains(tree, MiniPill), toolbar: contains(tree, 'IOSBrowserToolbar') };
}

const iPhonePortrait = { width: 390, height: 844 };
const iPhoneLandscape = { width: 844, height: 390 };
const iPadLandscape = { isPad: true, width: 1180, height: 820 };

test('the pill stays reachable on iPhone in portrait', () => {
  assert.equal(renderChrome(iPhonePortrait).pill, true);
});

test('the pill does not cover the video on iPhone in landscape', () => {
  assert.equal(renderChrome(iPhoneLandscape).pill, false);
});

test('the pill stays reachable on iPad in landscape outside the player fullscreen', () => {
  assert.equal(renderChrome(iPadLandscape).pill, true);
});

test('the pill hides during the player fullscreen held by the app', () => {
  assert.equal(renderChrome({ ...iPadLandscape, immersive: true }).pill, false);
});

test('the bottom bar stays on iPhone in portrait', () => {
  assert.equal(renderChrome({ ...iPhonePortrait, bars: true }).toolbar, true);
});

test('the bottom bar gives the screen to the video on iPhone in landscape', () => {
  assert.equal(renderChrome({ ...iPhoneLandscape, bars: true }).toolbar, false);
});

test('the bottom bar stays on iPad in landscape outside the player fullscreen', () => {
  assert.equal(renderChrome({ ...iPadLandscape, bars: true }).toolbar, true);
});
