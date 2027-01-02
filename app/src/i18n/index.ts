import { I18nManager, Platform, Settings } from 'react-native';

import en from './en.json';

/** Langue du téléphone ; sur iPhone, celle choisie pour l'appli si elle l'est. */
function deviceLanguage(): string {
  if (Platform.OS === 'ios') return String(Settings.get('AppleLanguages')?.[0] ?? '');
  return I18nManager.getConstants().localeIdentifier ?? '';
}

/** Français, sinon anglais : même règle que le site. */
export const locale: 'fr' | 'en' = /^fr\b|^fr_/i.test(deviceLanguage()) ? 'fr' : 'en';

/** Traduit un texte de l'appli : la clé est la phrase française. */
export function t(text: keyof typeof en, values: Record<string, string | number> = {}): string {
  const phrase: string = locale === 'fr' ? text : en[text];
  return phrase.replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match));
}
