import React from 'react';
import { StyleSheet, View } from 'react-native';

import { IconError, IconWifiOff } from './icons/ToolbarIcons';
import { COLORS } from '../theme';

/** Icône grise dans un rond, en tête d'une page de panne. */
export default function StatusIcon({ icon }: { icon: 'wifi-off' | 'error' }) {
  const Icon = icon === 'wifi-off' ? IconWifiOff : IconError;
  return (
    <View style={styles.circle}>
      <Icon size={26} color={COLORS.textSoft} />
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.fill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
});
