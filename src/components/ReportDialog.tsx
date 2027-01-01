import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import ReusableModal from './ui/reusable-modal';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';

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
                : 'bg-white/5 text-gray-300 border border-white/10 hover:bg-white/10'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      <Textarea
        value={details}
        onChange={(e) => onDetailsChange(e.target.value.slice(0, 500))}
        placeholder={t('comments.reportDetailsPlaceholder')}
        aria-label={t('comments.reportDetailsPlaceholder')}
        className="mb-5"
        rows={3}
      />

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="button" className="gap-2" onClick={onSubmit} disabled={!reason || submitting}>
          <Flag className="w-4 h-4" />
          {submitting ? t('common.loading') : t('comments.reportSubmit')}
        </Button>
      </div>
    </ReusableModal>
  );
}
