import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ReusableModal from './ui/reusable-modal';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { discordAuth } from '../services/discordAuth';
import { googleAuth } from '../services/googleAuth';
import { getResolvedAccountProvider } from '../utils/accountAuth';
import { PARENTAL_CODE_LENGTH } from '../utils/parentalCode';

export type ParentalCodeStep = 'ask' | 'create' | 'forgot';

/** Quatre cases remplies par un seul champ : le clavier du téléphone ne bouge pas d'une case à l'autre. */
const CodeInput: React.FC<{ label: string; disabled: boolean; onCode: (code: string) => void }> = ({ label, disabled, onCode }) => {
  const [value, setValue] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!disabled) ref.current?.focus();
  }, [disabled]);

  const change = (typed: string) => {
    const code = typed.replace(/[^0-9]/g, '').slice(0, PARENTAL_CODE_LENGTH);
    if (code.length < PARENTAL_CODE_LENGTH) return setValue(code);
    setValue('');
    onCode(code);
  };

  return (
    <label className="relative mx-auto flex w-fit cursor-text gap-3">
      <input
        ref={ref}
        aria-label={label}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={value}
        onChange={(event) => change(event.target.value)}
        className="peer absolute inset-0 h-full w-full cursor-text opacity-0"
      />
      {Array.from({ length: PARENTAL_CODE_LENGTH }, (_, index) => (
        <span
          key={index}
          aria-hidden="true"
          className={`flex h-14 w-12 items-center justify-center rounded-lg border border-white/10 bg-white/5 ${index === value.length ? 'peer-focus:ring-2 peer-focus:ring-white' : ''}`}
        >
          {(disabled || index < value.length) && <span className="h-3 w-3 rounded-full bg-white" />}
        </span>
      ))}
    </label>
  );
};

interface ParentalCodeModalProps {
  step: ParentalCodeStep | null;
  message: string;
  problem: string;
  onCode: (code: string) => Promise<void>;
  onForgot: () => void;
  onPhrase: (mnemonic: string) => void;
  onProblem: (problem: string) => void;
  onClose: () => void;
}

const ParentalCodeModal: React.FC<ParentalCodeModalProps> = ({
  step, message, problem, onCode, onForgot, onPhrase, onProblem, onClose,
}) => {
  const { t } = useTranslation();
  const [first, setFirst] = useState('');
  const [busy, setBusy] = useState(false);
  const [phrase, setPhrase] = useState('');
  const provider = getResolvedAccountProvider();

  useEffect(() => {
    setFirst('');
    setPhrase('');
  }, [step]);

  const typed = async (code: string) => {
    if (step === 'create') {
      onProblem('');
      if (!first) return setFirst(code);
      setFirst('');
      if (code !== first) return onProblem(t('parentalCode.differ'));
    }
    setBusy(true);
    await onCode(code);
    setBusy(false);
  };

  const signInAgain = () => {
    const options = { mode: 'parental-reset' as const, returnTo: window.location.pathname };
    if (provider === 'google') googleAuth.login(options);
    else discordAuth.login(options);
  };

  const text = step === 'forgot'
    ? t('parentalCode.forgotBody')
    : step === 'create'
      ? t(first ? 'parentalCode.confirm' : 'parentalCode.choose')
      : message || t('parentalCode.enter');

  return (
    <ReusableModal
      isOpen={step !== null}
      onClose={onClose}
      title={t(step === 'forgot' ? 'parentalCode.forgotTitle' : 'parentalCode.title')}
      className="max-w-md"
    >
      <div className="space-y-5 text-center">
        <p className="text-gray-300">{text}</p>
        {step !== 'forgot' && <CodeInput key={`${step}${first}`} label={text} disabled={busy} onCode={typed} />}
        {step === 'forgot' && provider === 'bip39' && (
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              onPhrase(phrase);
            }}
          >
            <Input
              type="password"
              autoComplete="off"
              aria-label={t('parentalCode.phrase')}
              placeholder={t('parentalCode.phrase')}
              value={phrase}
              onChange={(event) => setPhrase(event.target.value)}
            />
            <Button type="submit" size="lg" className="w-full" disabled={!phrase.trim()}>{t('parentalCode.continue')}</Button>
          </form>
        )}
        {step === 'forgot' && provider !== 'bip39' && (
          <Button size="lg" className="w-full" onClick={signInAgain}>
            {t('parentalCode.continueWith', { provider: provider === 'google' ? 'Google' : 'Discord' })}
          </Button>
        )}
        <p className="min-h-6 text-sm text-red-400" role="alert">{problem}</p>
        {step === 'ask' && <Button variant="ghost" size="sm" onClick={onForgot}>{t('parentalCode.forgot')}</Button>}
      </div>
    </ReusableModal>
  );
};

export default ParentalCodeModal;
