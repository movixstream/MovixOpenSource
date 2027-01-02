import React from 'react';
import {
  Platform,
  Pressable,
  requireNativeComponent,
  StyleSheet,
  Text,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useReduceMotion } from '../hooks/useReduceMotion';
import { COLORS, RADIUS } from '../theme';

export type AppButtonVariant = 'primary' | 'secondary' | 'destructive';

type Props = {
  title: string;
  onPress: () => void;
  variant?: AppButtonVariant;
  disabled?: boolean;
  /** Bouton plus bas (44 pt au lieu de 50 pt) pour les listes et en-têtes. */
  compact?: boolean;
  /** Nom de symbole SF affiché devant le titre sur iOS. */
  systemImage?: string;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link';
  /** Mise en page commune aux deux plateformes (flex, marges, largeur). */
  style?: StyleProp<ViewStyle>;
};

type NativeProps = {
  title: string;
  systemImage?: string;
  variant: AppButtonVariant;
  enabled: boolean;
  compact: boolean;
  label?: string;
  onButtonPress: (event: NativeSyntheticEvent<Record<string, never>>) => void;
  style?: StyleProp<ViewStyle>;
};

const NativeGlassButton = Platform.OS === 'ios'
  ? requireNativeComponent<NativeProps>('MovixGlassButton')
  : null;

/**
 * Bouton natif : SwiftUI Liquid Glass sur iOS (styles bordés système avant
 * iOS 26), bouton de Movix sur Android.
 */
export default function AppButton({
  title,
  onPress,
  variant = 'secondary',
  disabled = false,
  compact = false,
  systemImage,
  accessibilityLabel,
  accessibilityRole = 'button',
  style,
}: Props) {
  const reduceMotion = useReduceMotion();

  if (NativeGlassButton) {
    return (
      <NativeGlassButton
        title={title}
        systemImage={systemImage}
        variant={variant}
        enabled={!disabled}
        compact={compact}
        label={accessibilityLabel}
        onButtonPress={() => {
          if (!disabled) onPress();
        }}
        style={[{ height: compact ? 44 : 52 }, style]}
      />
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.button,
        compact && styles.compact,
        variant === 'secondary'
          ? { backgroundColor: pressed ? COLORS.fillPressed : COLORS.fill }
          : { backgroundColor: pressed ? COLORS.redPressed : COLORS.red },
        pressed && !reduceMotion && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}>
      <Text style={[styles.text, compact && styles.textCompact]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: RADIUS.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compact: {
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  pressed: {
    transform: [{ scale: 0.95 }],
  },
  disabled: {
    opacity: 0.5,
  },
  text: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  textCompact: {
    fontSize: 14,
  },
});
