import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog from '@/components/ui/confirm-dialog';

/**
 * La question « Confirmer ? » du site, à la place du `confirm()` du navigateur :
 * `if (!(await confirm(message))) return;`, avec `{confirmDialog}` dans le rendu.
 */
export function useConfirm(): [(message: string) => Promise<boolean>, ReactNode] {
  const { t } = useTranslation();
  const [question, setQuestion] = useState<{ message: string; answer: (ok: boolean) => void } | null>(null);

  const confirm = useCallback((message: string) => new Promise<boolean>((resolve) => {
    setQuestion({ message, answer: (ok) => { setQuestion(null); resolve(ok); } });
  }), []);

  return [confirm, (
    <ConfirmDialog
      isOpen={question !== null}
      title={t('common.confirm')}
      message={question?.message}
      variant="destructive"
      onConfirm={() => question?.answer(true)}
      onCancel={() => question?.answer(false)}
    />
  )];
}
