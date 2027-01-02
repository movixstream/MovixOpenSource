import React, { ReactNode, useEffect, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import AppButton from './AppButton';
import { IconClose } from './icons/ToolbarIcons';
import { useReduceMotion } from '../hooks/useReduceMotion';
import { t } from '../i18n';
import { COLORS, RADIUS } from '../theme';

// iOS refuse d'ouvrir une fenêtre pendant que l'autre se ferme.
const CLOSE_MS = 300;

export interface DialogAction {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

interface DialogOptions {
  title: string;
  body?: string;
  actions: DialogAction[];
  /** Fermée sans choix : croix, retour ou appui à côté. */
  onDismiss?: () => void;
}

type WindowProps = {
  visible: boolean;
  title: string;
  actions: DialogAction[];
  /** Absent : la fenêtre ne se ferme qu'avec un bouton. */
  onClose?: () => void;
  children?: ReactNode;
};

/** La fenêtre de Movix : titre, croix, contenu, boutons en bas à droite. */
export function DialogWindow({ visible, title, actions, onClose, children }: WindowProps) {
  const reduceMotion = useReduceMotion();

  return (
    <Modal
      transparent
      visible={visible}
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={onClose ?? (() => {})}
      statusBarTranslucent>
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
        />
        <View style={styles.card} accessibilityViewIsModal accessibilityRole="alert">
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            {onClose && (
              <Pressable
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('Fermer')}
                style={({ pressed }) => [styles.close, pressed && styles.closePressed]}>
                <IconClose size={20} color={COLORS.textMuted} />
              </Pressable>
            )}
          </View>
          {children}
          <View style={styles.actions}>
            {actions.map(action => (
              <AppButton
                key={action.text}
                title={action.text}
                onPress={() => action.onPress?.()}
                variant={
                  action.style === 'cancel'
                    ? 'secondary'
                    : action.style === 'destructive' ? 'destructive' : 'primary'
                }
                style={Platform.OS === 'ios' && styles.buttonIOS}
              />
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

// La dernière fenêtre hôte montée répond : sur iOS, une fenêtre ne s'ouvre pas
// par-dessus une page elle-même en fenêtre (réglages, journal), sauf depuis
// cette page. Chacune a donc son `DialogProvider`.
const hosts: Array<(options: DialogOptions) => void> = [];

/** Remplace l'alerte du téléphone. */
export function showDialog(
  title: string,
  body?: string,
  actions: DialogAction[] = [{ text: 'OK' }],
  onDismiss?: () => void,
): void {
  hosts[hosts.length - 1]?.({ title, body, actions, onDismiss });
}

export function DialogProvider({ children }: { children: ReactNode }) {
  // Le contenu reste pendant le fondu de fermeture.
  const [options, setOptions] = useState<DialogOptions>({ title: '', actions: [] });
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const show = (next: DialogOptions) => {
      setOptions(next);
      setVisible(true);
    };
    hosts.push(show);
    return () => {
      hosts.splice(hosts.indexOf(show), 1);
    };
  }, []);

  const close = (then?: () => void) => {
    setVisible(false);
    if (then) setTimeout(then, CLOSE_MS);
  };

  return (
    <>
      {children}
      <DialogWindow
        visible={visible}
        title={options.title}
        actions={options.actions.map(action => ({
          ...action,
          onPress: () => close(action.onPress),
        }))}
        onClose={() => close(options.onDismiss)}>
        {!!options.body && <Text style={styles.body}>{options.body}</Text>}
      </DialogWindow>
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: COLORS.window,
    borderRadius: RADIUS.window,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 8,
  },
  title: {
    flex: 1,
    color: COLORS.text,
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 26,
  },
  close: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginTop: -3,
    marginRight: -6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closePressed: {
    backgroundColor: COLORS.fill,
  },
  body: {
    color: COLORS.textMuted,
    fontSize: 15,
    lineHeight: 22,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 20,
  },
  buttonIOS: {
    flex: 1,
  },
});
