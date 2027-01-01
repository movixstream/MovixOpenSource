import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import AppButton from '../components/AppButton';
import type { DownloadProgress } from '../services/updateDownloader';
import type {
  UpdateError,
  UpdateManifest,
  UpdateStage,
} from '../hooks/useAppUpdate';
import { isValidHttpsUpdateUrl } from '../hooks/useAppUpdate';
import { t } from '../i18n';

type Props = {
  manifest: UpdateManifest;
  stage: UpdateStage;
  progress: DownloadProgress | null;
  error: UpdateError | null;
  locale: 'fr' | 'en';
  onCancel: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
};

function formatBytes(bytes: number): string {
  if (bytes <= 0) return t('{size} Mo', { size: 0 });
  return t('{size} Mo', { size: (bytes / (1024 * 1024)).toFixed(1) });
}

function formatEta(bytesRemaining: number, bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) return '…';
  const seconds = Math.ceil(bytesRemaining / bytesPerSecond);
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function errorLabel(error: UpdateError | null): string {
  switch (error) {
    case 'network':
      return t('Problème de connexion');
    case 'sha_mismatch':
      return t('Fichier corrompu, réessaye');
    case 'disk':
      return t("Espace insuffisant sur l'appareil");
    case 'install_denied':
      return t('Installation annulée ou bloquée. Tu peux réessayer sans retélécharger.');
    case 'unknown':
    default:
      return t('Erreur inattendue');
  }
}

export default function UpdateScreen({
  manifest,
  stage,
  progress,
  error,
  locale,
  onCancel,
  onOpenSettings,
  onRetry,
}: Props) {
  const barAnim = useRef(new Animated.Value(0)).current;
  const lastTick = useRef<{ t: number; b: number } | null>(null);
  const [bps, setBps] = useState(0);
  const [iosOpenError, setIosOpenError] = useState(false);
  const iosUpdateUrl = manifest.iosAction?.url ?? null;
  const opensAltStore = manifest.iosAction?.altStore === true;

  const openIosUpdatePage = useCallback(async () => {
    setIosOpenError(false);
    if (opensAltStore && iosUpdateUrl) {
      // canOpenURL refuserait ce schéma, absent d'Info.plist ; openURL échoue
      // de lui-même si AltStore n'est pas installé.
      Linking.openURL(iosUpdateUrl).catch(() => setIosOpenError(true));
      return;
    }
    if (!isValidHttpsUpdateUrl(iosUpdateUrl)) {
      setIosOpenError(true);
      return;
    }

    try {
      const supported = await Linking.canOpenURL(iosUpdateUrl);
      if (!supported) {
        setIosOpenError(true);
        return;
      }
      await Linking.openURL(iosUpdateUrl);
    } catch {
      setIosOpenError(true);
    }
  }, [iosUpdateUrl, opensAltStore]);

  // Compute bytes-per-second from last 3 ticks (rolling average)
  const bpsSamples = useRef<number[]>([]);
  useEffect(() => {
    if (!progress) return;
    const now = Date.now();
    if (lastTick.current) {
      const dt = (now - lastTick.current.t) / 1000;
      const db = progress.bytesDownloaded - lastTick.current.b;
      if (dt > 0 && db >= 0) {
        bpsSamples.current.push(db / dt);
        if (bpsSamples.current.length > 3) bpsSamples.current.shift();
        const avg =
          bpsSamples.current.reduce((a, b) => a + b, 0) /
          bpsSamples.current.length;
        setBps(avg);
      }
    }
    lastTick.current = { t: now, b: progress.bytesDownloaded };
  }, [progress]);

  const percent = useMemo(() => {
    if (!progress || progress.bytesTotal <= 0) return 0;
    return Math.min(
      100,
      Math.floor((progress.bytesDownloaded / progress.bytesTotal) * 100),
    );
  }, [progress]);

  useEffect(() => {
    Animated.timing(barAnim, {
      toValue: percent,
      duration: 400,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    }).start();
  }, [percent, barAnim]);

  const notes =
    manifest.releaseNotes[locale] || manifest.releaseNotes.fr || '';

  const barWidth = barAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  const downloaded = progress?.bytesDownloaded ?? 0;
  const total = progress?.bytesTotal ?? manifest.apkSizeBytes ?? 0;
  const remaining = Math.max(0, total - downloaded);

  if (Platform.OS === 'ios') {
    return (
      <View style={styles.container}>
        <View style={styles.inner}>
          <Image
            source={require('../../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')}
            style={styles.icon}
            resizeMode="contain"
          />
          <Text style={styles.title}>{t('Mise à jour vers {version}', { version: manifest.version })}</Text>
          {!!notes && (
            <View style={styles.notesCard}>
              <Text style={styles.notesTitle}>{t('Nouveautés')}</Text>
              <ScrollView style={styles.notesScroll} nestedScrollEnabled>
                <Text style={styles.notes}>{notes}</Text>
              </ScrollView>
            </View>
          )}
          <Text style={styles.statusText}>
            {opensAltStore
              ? t('Cette version est prête dans AltStore. Sur la page de Movix, touche le bouton de mise à jour.')
              : t('La page de la version iOS s’ouvre dans ton navigateur. Le fichier doit ensuite être signé et installé avec un outil externe.')}
          </Text>
          {iosOpenError && (
            <Text style={styles.errorText}>
              {opensAltStore
                ? t('Impossible d’ouvrir AltStore. Ouvre-le toi-même pour mettre Movix à jour.')
                : t('Impossible d’ouvrir la page de mise à jour sécurisée.')}
            </Text>
          )}
          <UpdateButton
            title={opensAltStore ? t('Ouvrir AltStore') : t('Télécharger l’IPA')}
            primary
            link
            systemImage={
              opensAltStore ? 'arrow.up.forward.square' : 'arrow.down.circle'
            }
            onPress={openIosUpdatePage}
          />
          {!manifest.mandatory && (
            <UpdateButton title={t('Plus tard')} onPress={onCancel} />
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.inner}>
        <Image
          source={require('../../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')}
          style={styles.icon}
          resizeMode="contain"
        />
        <Text style={styles.title}>
          {stage === 'error'
            ? t('Échec de la mise à jour')
            : t('Mise à jour vers {version}', { version: manifest.version })}
        </Text>

        {!!notes && stage !== 'error' && (
          <View style={styles.notesCard}>
            <Text style={styles.notesTitle}>{t('Nouveautés')}</Text>
            <ScrollView style={styles.notesScroll} nestedScrollEnabled>
              <Text style={styles.notes}>{notes}</Text>
            </ScrollView>
          </View>
        )}

        {stage === 'downloading' && (
          <>
            <View style={styles.barOuter}>
              <Animated.View style={[styles.barInner, { width: barWidth }]} />
            </View>
            <Text style={styles.progressPercent}>{percent} %</Text>
            <Text style={styles.progressDetail}>
              {formatBytes(downloaded)} / {formatBytes(total)}
            </Text>
            <Text style={styles.progressDetail}>
              {bps > 0
                ? t('{speed} Mo/s · {time} restantes', { speed: (bps / (1024 * 1024)).toFixed(1), time: formatEta(remaining, bps) })
                : t('Démarrage…')}
            </Text>

            {!manifest.mandatory && (
              <UpdateButton title={t('Annuler')} onPress={onCancel} />
            )}
          </>
        )}

        {stage === 'verifying' && (
          <Text style={styles.statusText}>{t('Vérification du fichier…')}</Text>
        )}

        {stage === 'installing' && (
          <Text style={styles.statusText}>
            {t("Ouverture du programme d'installation…")}
          </Text>
        )}

        {stage === 'need_permission' && (
          <>
            <Text style={styles.statusText}>
              {t('Autorise Movix à installer des APK pour continuer.')}
            </Text>
            <UpdateButton
              title={t('Ouvrir les réglages')}
              primary
              systemImage="gearshape"
              onPress={onOpenSettings}
            />
            {!manifest.mandatory && (
              <UpdateButton title={t('Annuler')} onPress={onCancel} />
            )}
          </>
        )}

        {stage === 'error' && (
          <>
            <Text style={styles.errorText}>{errorLabel(error)}</Text>
            <UpdateButton
              title={t('Réessayer')}
              primary
              systemImage="arrow.clockwise"
              onPress={onRetry}
            />
            {!manifest.mandatory && (
              <UpdateButton title={t('Plus tard')} onPress={onCancel} />
            )}
          </>
        )}
      </View>
    </View>
  );
}

function UpdateButton({
  title,
  onPress,
  primary = false,
  link = false,
  systemImage,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  link?: boolean;
  systemImage?: string;
}) {
  return (
    <AppButton
      title={title}
      onPress={onPress}
      variant={primary ? 'primary' : 'secondary'}
      systemImage={systemImage}
      accessibilityRole={link ? 'link' : 'button'}
      style={styles.buttonLayout}
      fallbackStyle={[styles.button, primary ? styles.buttonPrimary : styles.buttonSecondary]}
      fallbackTextStyle={primary ? styles.buttonTextPrimary : styles.buttonTextSecondary}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  inner: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
  },
  icon: {
    width: 96,
    height: 96,
    marginBottom: 24,
    borderRadius: 24,
  },
  title: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 16,
    textAlign: 'center',
  },
  notesCard: {
    width: '100%',
    backgroundColor: '#151515',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#1f1f1f',
    padding: 14,
    marginBottom: 24,
  },
  notesTitle: {
    color: '#c4c4c4',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  notesScroll: {
    maxHeight: 120,
  },
  notes: {
    color: '#d0d0d0',
    fontSize: 14,
    lineHeight: 20,
  },
  barOuter: {
    width: '100%',
    height: 10,
    backgroundColor: '#1c1c1c',
    borderRadius: 5,
    overflow: 'hidden',
    marginBottom: 10,
  },
  barInner: {
    height: '100%',
    backgroundColor: '#dc2626',
    borderRadius: 5,
  },
  progressPercent: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 8,
  },
  progressDetail: {
    color: '#8a8a8a',
    fontSize: 13,
    marginBottom: 4,
  },
  statusText: {
    color: '#c4c4c4',
    fontSize: 15,
    marginTop: 16,
    marginBottom: 16,
    textAlign: 'center',
  },
  errorText: {
    color: '#ff6b6b',
    fontSize: 15,
    marginTop: 16,
    marginBottom: 24,
    textAlign: 'center',
  },
  buttonLayout: {
    width: '100%',
    marginTop: 12,
  },
  button: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimary: {
    backgroundColor: '#dc2626',
  },
  buttonSecondary: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#333333',
  },
  buttonTextPrimary: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  buttonTextSecondary: {
    color: '#c4c4c4',
    fontSize: 15,
    fontWeight: '500',
  },
});
