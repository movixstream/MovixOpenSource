import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import AppButton from './AppButton';
import StatusIcon from './StatusIcon';
import { COLORS } from '../theme';
import { t } from '../i18n';

interface Props {
  telegramUrl: string;
  onRetry: () => void;
}

export default function MirrorErrorScreen({ telegramUrl, onRetry }: Props) {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}>
      <View style={styles.content}>
        <StatusIcon icon="wifi-off" />
        <Text style={styles.title}>{t('Movix injoignable')}</Text>
        <Text style={styles.body}>
          {t('Tous les domaines Movix semblent bloqués ou hors ligne. Rejoins le canal Matrix pour récupérer le nouveau lien officiel.')}
        </Text>

        <AppButton
          title={t('Ouvrir Matrix')}
          variant="primary"
          systemImage="bubble.left.and.bubble.right.fill"
          accessibilityRole="link"
          onPress={() => Linking.openURL(telegramUrl)}
          style={[styles.buttonLayout, { marginBottom: 12 }]}
        />

        <AppButton
          title={t('Réessayer')}
          systemImage="arrow.clockwise"
          onPress={onRetry}
          style={styles.buttonLayout}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    color: COLORS.text,
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 12,
    textAlign: 'center',
  },
  body: {
    color: COLORS.textMuted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 32,
  },
  buttonLayout: {
    minWidth: 200,
  },
});
