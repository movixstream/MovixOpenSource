import React from 'react';
import { useTranslation } from 'react-i18next';
import { Crown } from 'lucide-react';
import AccessCodeForm from './AccessCodeForm';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import ReusableModal from '@/components/ui/reusable-modal';

interface VipModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const VipModal: React.FC<VipModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation();
  return (
    <ReusableModal isOpen={isOpen} onClose={onClose} title={t('vip.accessMovixVip')} className="max-w-md">
      <div>
        <AccessCodeForm isModal={true} />

        <div className="mt-6 pt-6 border-t border-white/10 text-center">
          <Link
            to="/vip"
            onClick={onClose}
            className="inline-flex items-center gap-2 text-sm text-yellow-500 hover:text-yellow-400 font-medium transition-colors"
          >
            <Crown className="w-4 h-4" />
            {t('vip.discoverBenefits')}
          </Link>
        </div>
      </div>
    </ReusableModal>
  );
};

export default VipModal;
