import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  BackHandler,
  Platform,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  AppState,
  PlatformColor,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WebViewNavigation } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';

import WebViewBrowser, { type WebViewBrowserRef } from '../components/WebViewBrowser';
import BrowserToolbar from '../components/BrowserToolbar';
import IOSBrowserToolbar from '../components/ios/IOSBrowserToolbar';
import AppButton from '../components/AppButton';
import MiniPill from '../components/MiniPill';
import MirrorErrorScreen from '../components/MirrorErrorScreen';
import { setLocalPlaybackAwake } from '../services/playbackAwake';
import { setPictureInPicturePlaybackActive } from '../services/pictureInPicture';
import { useBrowserUIPrefs } from '../hooks/useBrowserUIPrefs';
import {
  getAppChromeState,
  resetAppChromeState,
  subscribeAppChrome,
} from '../services/appChrome';
import { setSystemBarsImmersive } from '../services/systemBars';
import { APP_EXIT_FULLSCREEN_EVENT } from '../injection/app-chrome-shim';
import { useAddress } from '../context/AddressContext';
import SettingsScreen from './SettingsScreen';

const MAX_NETWORK_RETRIES = 2;
const NETWORK_RETRY_WINDOW_MS = 30_000;
const NETWORK_RETRY_DELAY_MS = 1000;
// Délai laissé à la page pour quitter son plein écran après un retour Android.
const EXIT_FULLSCREEN_GRACE_MS = 400;

export default function BrowserScreen() {
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebViewBrowserRef>(null);
  const { prefs: uiPrefs } = useBrowserUIPrefs();
  const { config, isLoading, refresh } = useAddress();

  const navBarHidden = !uiPrefs.showNavBar;
  const toolbarHidden = !uiPrefs.showUrlBar && !uiPrefs.showNavBar;

  const urlChain = useMemo(() => {
    if (!config) return [];
    return [config.primaryUrl, ...config.mirrors];
  }, [config]);

  const [mirrorIndex, setMirrorIndex] = useState(0);
  const [allMirrorsFailed, setAllMirrorsFailed] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentUrl, setCurrentUrl] = useState('');
  const [dnsEnabled, setDnsEnabled] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [isPictureInPictureActive, setIsPictureInPictureActive] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Plein écran du lecteur demandé par la page : l'app s'efface.
  const [appChrome, setAppChrome] = useState(getAppChromeState);
  useEffect(() => subscribeAppChrome(setAppChrome), []);
  const immersive = appChrome.immersive;
  const immersiveRef = useRef(immersive);
  immersiveRef.current = immersive;
  // Sur iPhone, ce plein écran n'existe pas : en paysage, le lecteur remplit
  // la WebView sans que l'app le sache. La barre du bas et le pill s'effacent
  // donc comme en plein écran, pour ne pas mordre sur la vidéo.
  const { width, height } = useWindowDimensions();
  const iPhoneLandscape = Platform.OS === 'ios' && !Platform.isPad && width > height;

  // iOS : l'heure et la batterie suivent les contrôles du lecteur en plein
  // écran.
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    StatusBar.setHidden(appChrome.statusBarHidden, 'fade');
  }, [appChrome.statusBarHidden]);
  useEffect(() => () => {
    if (Platform.OS === 'ios') StatusBar.setHidden(false, 'fade');
  }, []);

  // Android : barre d'état et barre de navigation cachées pendant tout le
  // plein écran ; un glissement depuis le bord les rappelle un instant.
  useEffect(() => {
    setSystemBarsImmersive(immersive);
  }, [immersive]);
  useEffect(() => () => setSystemBarsImmersive(false), []);
  const networkRetriesRef = useRef({ count: 0, since: 0 });

  const activeUrl = urlChain[mirrorIndex] ?? '';

  useEffect(() => {
    AsyncStorage.getItem('dns_enabled').then(val => {
      setDnsEnabled(val === 'true');
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsVisible) {
        setSettingsVisible(false);
        return true;
      }
      if (immersiveRef.current) {
        // Retour = sortir du plein écran, pas quitter la page. Un site trop
        // ancien pour comprendre la demande garde le plein écran : on rend
        // alors l'interface de l'app et on recule comme avant.
        webViewRef.current?.injectJavaScript(
          `window.dispatchEvent(new Event(${JSON.stringify(APP_EXIT_FULLSCREEN_EVENT)}));true;`,
        );
        setTimeout(() => {
          if (!immersiveRef.current) return;
          resetAppChromeState();
          webViewRef.current?.goBack();
        }, EXIT_FULLSCREEN_GRACE_MS);
        return true;
      }
      if (canGoBack) {
        webViewRef.current?.goBack();
        return true;
      }
      return false;
    });

    return () => handler.remove();
  }, [canGoBack, settingsVisible]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        webViewRef.current?.refreshCastShimStatus();
        AsyncStorage.getItem('dns_enabled').then(val => {
          setDnsEnabled(val === 'true');
        });
      }
    });
    return () => subscription.remove();
  }, [activeUrl]);

  useEffect(() => () => {
    setPictureInPicturePlaybackActive(false);
    setLocalPlaybackAwake(false);
  }, []);

  const onPictureInPictureModeChange = useCallback((active: boolean) => {
    if (active) {
      setSettingsVisible(false);
    }
    setIsPictureInPictureActive(active);
  }, []);

  const onNavigationStateChange = useCallback((state: WebViewNavigation) => {
    setCanGoBack(state.canGoBack);
    setCanGoForward(state.canGoForward);
    setLoading(state.loading ?? false);
    if (state.url) setCurrentUrl(state.url);
  }, []);

  const onWebViewError = useCallback(
    (description: string) => {
      console.warn('[BrowserScreen] WebView error', description, 'on', activeUrl);
      // Le réseau a changé pendant le chargement (VPN DNS qui démarre, passage
      // Wi-Fi/4G) : le miroir n'y est pour rien, on recharge le même.
      const now = Date.now();
      const retries = networkRetriesRef.current;
      if (now - retries.since > NETWORK_RETRY_WINDOW_MS) {
        retries.count = 0;
        retries.since = now;
      }
      if (
        description.includes('ERR_NETWORK_CHANGED') &&
        retries.count < MAX_NETWORK_RETRIES
      ) {
        retries.count += 1;
        setTimeout(() => setLoadAttempt(n => n + 1), NETWORK_RETRY_DELAY_MS);
        return;
      }
      if (mirrorIndex + 1 < urlChain.length) {
        setMirrorIndex(i => i + 1);
      } else {
        setAllMirrorsFailed(true);
      }
    },
    [activeUrl, mirrorIndex, urlChain.length],
  );

  const closeSettings = useCallback(() => {
    setSettingsVisible(false);
    AsyncStorage.getItem('dns_enabled').then(val => {
      setDnsEnabled(val === 'true');
    });
  }, []);

  const onRetry = useCallback(async () => {
    setAllMirrorsFailed(false);
    setMirrorIndex(0);
    await refresh();
  }, [refresh]);

  if (isLoading || !config) {
    return (
      <View style={[styles.container, styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#8b5cf6" />
      </View>
    );
  }

  if (allMirrorsFailed) {
    return (
      <MirrorErrorScreen telegramUrl={config.telegramUrl} onRetry={onRetry} />
    );
  }

  return (
    <View style={[styles.container, {
      paddingTop: isPictureInPictureActive || immersive ? 0 : insets.top,
    }]}>
      <View style={styles.webViewContainer}>
        <WebViewBrowser
          key={`${activeUrl}#${loadAttempt}`}
          ref={webViewRef}
          url={activeUrl}
          onNavigationStateChange={onNavigationStateChange}
          onError={onWebViewError}
          onPictureInPictureModeChange={onPictureInPictureModeChange}
        />
      </View>

      {!isPictureInPictureActive && !immersive && !iPhoneLandscape && !toolbarHidden && (
        <View style={{ paddingBottom: insets.bottom }}>
          {Platform.OS === 'ios' ? (
            <IOSBrowserToolbar
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              loading={loading}
              currentUrl={currentUrl}
              dnsEnabled={dnsEnabled}
              showUrlBar={uiPrefs.showUrlBar}
              showNavBar={uiPrefs.showNavBar}
              onGoBack={() => webViewRef.current?.goBack()}
              onGoForward={() => webViewRef.current?.goForward()}
              onReload={() => webViewRef.current?.reload()}
              onHome={() => webViewRef.current?.loadUrl(activeUrl)}
              onSettings={() => setSettingsVisible(true)}
            />
          ) : (
            <BrowserToolbar
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              loading={loading}
              currentUrl={currentUrl}
              dnsEnabled={dnsEnabled}
              showUrlBar={uiPrefs.showUrlBar}
              showNavBar={uiPrefs.showNavBar}
              onGoBack={() => webViewRef.current?.goBack()}
              onGoForward={() => webViewRef.current?.goForward()}
              onReload={() => webViewRef.current?.reload()}
              onHome={() => webViewRef.current?.loadUrl(activeUrl)}
              onSettings={() => setSettingsVisible(true)}
            />
          )}
        </View>
      )}

      <Modal
        visible={!isPictureInPictureActive && settingsVisible}
        animationType="slide"
        onRequestClose={closeSettings}>
        <View style={[styles.modalContainer, { paddingTop: insets.top }]}>
          {Platform.OS === 'ios' ? (
            // Pas de surface en verre sous le bouton : Liquid Glass ne doit
            // pas s'empiler sur une autre couche de verre.
            <View style={styles.modalHeaderIOS}>
              <AppButton
                title="Fermer"
                compact
                accessibilityLabel="Fermer les paramètres"
                onPress={closeSettings}
                style={styles.closeButtonIOS}
              />
              <Text style={styles.modalTitle}>Paramètres</Text>
              <View style={styles.closeButtonIOS} />
            </View>
          ) : (
            <View style={styles.modalHeader}>
              <TouchableOpacity onPress={closeSettings} style={styles.closeButton}>
                <Text style={styles.closeText}>Fermer</Text>
              </TouchableOpacity>
              <Text style={styles.modalTitle}>Paramètres</Text>
              <View style={styles.closeButton} />
            </View>
          )}
          <SettingsScreen />
        </View>
      </Modal>

      {!isPictureInPictureActive && !immersive && !iPhoneLandscape && navBarHidden && (
        <MiniPill onPress={() => setSettingsVisible(true)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  webViewContainer: {
    flex: 1,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#111111',
    borderBottomWidth: 1,
    borderBottomColor: '#1f1f1f',
  },
  modalHeaderIOS: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    minHeight: 56,
  },
  modalTitle: {
    color: Platform.OS === 'ios' ? PlatformColor('labelColor') : '#ffffff',
    fontSize: 17,
    fontWeight: '600',
  },
  closeButton: {
    width: 60,
    minHeight: 44,
    justifyContent: 'center',
  },
  closeButtonIOS: {
    width: 100,
  },
  closeText: {
    color: Platform.OS === 'ios' ? PlatformColor('systemPurpleColor') : '#8b5cf6',
    fontSize: 15,
    fontWeight: '500',
  },
});
