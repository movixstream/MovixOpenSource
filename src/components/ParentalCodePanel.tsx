import React from 'react';
import { KeyRound, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';
import { useParentalCode } from '../context/ParentalCodeContext';

/** Bloc « Code parental » de « Gérer les profils ». */
const ParentalCodePanel: React.FC = () => {
  const { t } = useTranslation();
  const { hasCode, chooseCode, removeCode } = useParentalCode();
  return (
    <div className="mx-auto mb-8 flex max-w-2xl flex-col items-center gap-4 rounded-xl bg-gray-900 p-4 text-center sm:flex-row sm:p-5 sm:text-left">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-600/20">
        <Lock className="h-5 w-5 text-red-500" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-white">{t('parentalCode.title')}</p>
        <p className="text-sm text-gray-400">{t(hasCode ? 'parentalCode.on' : 'parentalCode.off')}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        {hasCode && <Button variant="outline" onClick={removeCode}>{t('parentalCode.remove')}</Button>}
        <Button variant="secondary" className="gap-2" onClick={chooseCode}>
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          {t(hasCode ? 'parentalCode.change' : 'parentalCode.create')}
        </Button>
      </div>
    </div>
  );
};

export default ParentalCodePanel;
