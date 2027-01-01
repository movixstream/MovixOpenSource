import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';

/** Page injoignable : ce qui manque, quoi faire, et « Réessayer ». Mêmes mots que les applis télé. */
export function LoadFailure({ title, onRetry }: { title: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mx-auto max-w-[480px] py-20 text-center text-white">
      <h2 className="mb-3 text-2xl font-bold">{title}</h2>
      <p className="mb-8 text-white/60">{t('errors.checkConnection')}</p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex h-12 items-center gap-2 rounded-[14px] bg-red-600 px-5 font-semibold text-white outline-none transition-[background-color,transform] duration-200 hover:bg-red-700 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none"
      >
        <RefreshCw className="h-5 w-5" aria-hidden="true" />
        {t('common.retry')}
      </button>
    </div>
  );
}
