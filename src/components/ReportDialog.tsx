import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import ReusableModal from './ui/reusable-modal';

interface ReportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  reasons: { value: string; label: string }[];
  reason: string;
  onReasonChange: (reason: string) => void;
  details: string;
  onDetailsChange: (details: string) => void;
  submitting: boolean;
  onSubmit: () => void;
}

/** Signaler un commentaire, une réponse ou une liste partagée. */
export default function ReportDialog({
  isOpen, onClose, reasons, reason, onReasonChange, details, onDetailsChange, submitting, onSubmit,
}: ReportDialogProps) {
  const { t } = useTranslation();
  return (
    <ReusableModal
      isOpen={isOpen}
      onClose={onClose}
      title={<><Flag className="w-5 h-5 text-orange-500" aria-hidden="true" />{t('comments.reportTitle')}</>}
      className="max-w-md"
    >
      <div className="space-y-3 mb-5">
        {reasons.map((r) => (
          <button
            key={r.value}
            type="button"
            aria-pressed={reason === r.value}
            onClick={() => onReasonChange(r.value)}
            className={`w-full text-left px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${
              reason === r.value
                ? 'bg-orange-600/20 text-orange-400 border border-orange-500/50'
                : 'bg-gray-800 text-gray-300 border border-gray-700/50 hover:bg-gray-700'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      <textarea
        value={details}
        onChange={(e) => onDetailsChange(e.target.value.slice(0, 500))}
        placeholder={t('comments.reportDetailsPlaceholder')}
        aria-label={t('comments.reportDetailsPlaceholder')}
        className="w-full bg-gray-800 text-white text-sm rounded-xl px-4 py-3 border border-gray-700/50 focus:border-orange-500/50 focus:outline-none resize-none mb-5"
        rows={3}
      />

      <div className="flex gap-3">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 px-4 py-2.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-medium transition-colors text-sm"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={!reason || submitting}
          className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:bg-gray-700 disabled:text-gray-500 text-white rounded-[14px] font-medium transition-colors text-sm flex items-center justify-center gap-2"
        >
          <Flag className="w-4 h-4" />
          {submitting ? t('common.loading') : t('comments.reportSubmit')}
        </button>
      </div>
    </ReusableModal>
  );
}
