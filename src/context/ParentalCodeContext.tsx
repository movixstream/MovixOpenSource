import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import ParentalCodeModal, { type ParentalCodeStep } from '../components/ParentalCodeModal';
import { problemOf, takeResetProof, type ResetProof } from '../utils/parentalCode';

const API_URL = import.meta.env.VITE_MAIN_API;

interface ParentalCodeContextType {
  /** Le compte a un code parental. */
  hasCode: boolean;
  setHasCode: (hasCode: boolean) => void;
  /** Demande le code et le vérifie. `null` : fenêtre fermée. */
  askCode: (message?: string) => Promise<string | null>;
  /** Crée le code, ou le change après avoir demandé l'actuel. */
  chooseCode: () => Promise<void>;
  removeCode: () => Promise<void>;
}

const ParentalCodeContext = createContext<ParentalCodeContextType>({
  hasCode: false,
  setHasCode: () => {},
  askCode: async () => null,
  chooseCode: async () => {},
  removeCode: async () => {},
});

const request = (method: 'post' | 'put' | 'delete', path: string, data: object) => axios.request({
  method,
  url: `${API_URL}/api/${path}`,
  data,
  headers: { Authorization: `Bearer ${localStorage.getItem('auth_token') || ''}` },
});

export const ParentalCodeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useTranslation();
  const [hasCode, setHasCode] = useState(false);
  const [step, setStep] = useState<ParentalCodeStep | null>(null);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  // Ce que le nouveau code doit présenter : le code actuel, ou une nouvelle connexion.
  const currentCode = useRef<string>();
  const proof = useRef<ResetProof | null>(null);
  const answer = useRef<((code: string | null) => void) | null>(null);

  const close = useCallback((code: string | null = null) => {
    setStep(null);
    proof.current = null;
    answer.current?.(code);
    answer.current = null;
  }, []);

  const open = useCallback((next: ParentalCodeStep) => {
    setProblem('');
    setStep(next);
  }, []);

  const askCode = useCallback((text = '') => new Promise<string | null>((resolve) => {
    answer.current?.(null);
    answer.current = resolve;
    setMessage(text);
    open('ask');
  }), [open]);

  const chooseCode = useCallback(async () => {
    currentCode.current = undefined;
    if (hasCode) {
      const code = await askCode();
      if (code === null) return;
      currentCode.current = code;
    }
    open('create');
  }, [askCode, hasCode, open]);

  const removeCode = useCallback(async () => {
    const code = await askCode();
    if (code === null) return;
    try {
      await request('delete', 'profiles/parental', { parentalCode: code });
      setHasCode(false);
      toast.success(t('parentalCode.removed'));
    } catch (error) {
      toast.error(t(problemOf(error)));
    }
  }, [askCode, t]);

  // Retour de Discord ou Google après « Code oublié ? ».
  useEffect(() => {
    const stored = takeResetProof();
    if (!stored) return;
    proof.current = stored;
    open('create');
  }, [open]);

  const submit = async (code: string) => {
    setProblem('');
    try {
      if (step === 'ask') {
        await request('post', 'profiles/parental/check', { parentalCode: code });
      } else {
        await (proof.current
          ? request('post', 'auth/parental/reset', { ...proof.current, code })
          : request('put', 'profiles/parental', { code, parentalCode: currentCode.current }));
        setHasCode(true);
        toast.success(t('parentalCode.saved'));
      }
      close(code);
    } catch (error) {
      // Phrase d'un autre compte : revenir à sa saisie plutôt qu'au choix du code.
      if (step === 'create' && proof.current) setStep('forgot');
      setProblem(t(problemOf(error)));
    }
  };

  const value = useMemo(
    () => ({ hasCode, setHasCode, askCode, chooseCode, removeCode }),
    [hasCode, askCode, chooseCode, removeCode],
  );

  return (
    <ParentalCodeContext.Provider value={value}>
      {children}
      <ParentalCodeModal
        step={step}
        message={message}
        problem={problem}
        onCode={submit}
        onForgot={() => open('forgot')}
        onPhrase={(mnemonic) => {
          proof.current = { provider: 'bip39', mnemonic };
          open('create');
        }}
        onProblem={setProblem}
        onClose={() => close()}
      />
    </ParentalCodeContext.Provider>
  );
};

export const useParentalCode = () => useContext(ParentalCodeContext);
