import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { DialogWindow } from './Dialog';
import type { Manifest } from '../services/versionCheck';
import { t } from '../i18n';
import { COLORS } from '../theme';

type Props = {
  manifest: Manifest;
  locale: 'fr' | 'en';
  onLater: () => void;
  onUpdate: () => void;
};

export default function UpdateDialog({
  manifest,
  locale,
  onLater,
  onUpdate,
}: Props) {
  const notes =
    manifest.releaseNotes[locale] || manifest.releaseNotes.fr || '';
  const sizeMb = (manifest.apkSizeBytes / (1024 * 1024)).toFixed(1);

  return (
    <DialogWindow
      visible
      title={t('Nouvelle version {version} disponible', { version: manifest.version })}
      // Mise à jour obligatoire : ni croix, ni retour, ni « Plus tard ».
      onClose={manifest.mandatory ? undefined : onLater}
      actions={[
        ...(manifest.mandatory ? [] : [{ text: t('Plus tard'), style: 'cancel' as const, onPress: onLater }]),
        { text: t('Mettre à jour'), onPress: onUpdate },
      ]}>
      <Text style={styles.subtitle}>{t('Taille : {size} Mo', { size: sizeMb })}</Text>
      {!!notes && (
        <ScrollView style={styles.notesBox} nestedScrollEnabled>
          <Text style={styles.notes}>{notes}</Text>
        </ScrollView>
      )}
    </DialogWindow>
  );
}

const styles = StyleSheet.create({
  subtitle: {
    color: COLORS.textMuted,
    fontSize: 13,
    marginBottom: 14,
  },
  notesBox: {
    maxHeight: 160,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  notes: {
    color: COLORS.textSoft,
    fontSize: 14,
    lineHeight: 20,
  },
});
