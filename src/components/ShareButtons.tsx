import React, { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { Share2, Facebook, Twitter, Link as LinkIcon, Check } from 'lucide-react';
import { copyText } from '../utils/clipboard';
import ReusableModal from '@/components/ui/reusable-modal';

interface ShareButtonsProps {
  title: string;
  description?: string;
  imageUrl?: string;
  url?: string;
  /** Remplace le bouton par défaut ; `open` ouvre la fenêtre de partage. */
  renderTrigger?: (open: (event?: React.MouseEvent) => void) => React.ReactNode;
}

const ShareButtons: React.FC<ShareButtonsProps> = ({ title, description = '', url = '', renderTrigger }) => {
  const { t, i18n } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const lastClosedRef = useRef<number>(0);
  const lastOpenedRef = useRef<number>(0);
  
  const baseShareUrl = url || window.location.href;
  const shareLanguage = i18n.language.toLowerCase().startsWith('en') ? 'en' : 'fr';

  const buildLocalizedShareUrl = () => {
    try {
      const parsedUrl = new URL(baseShareUrl, window.location.origin);
      parsedUrl.searchParams.set('lang', shareLanguage);
      return parsedUrl.toString();
    } catch {
      return baseShareUrl;
    }
  };

  const shareUrl = buildLocalizedShareUrl();
  const shareText = `${title}${description ? ` - ${description.replace(/\s+/g, ' ').trim()}` : ''}`;
  
  const shareOnFacebook = () => {
    const url = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(title)}`;
    window.open(url, '_blank', 'width=600,height=400');
  };
  
  const shareOnTwitter = () => {
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`;
    window.open(url, '_blank', 'width=600,height=400');
  };
  
  const handleClose = () => {
    // Un double clic sur le bouton fermerait la fenêtre à peine ouverte.
    if (Date.now() - lastOpenedRef.current < 300) return;
    lastClosedRef.current = Date.now();
    setIsOpen(false);
  };

  const copyToClipboard = async () => {
    if (await copyText(shareUrl)) {
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } else {
      console.error('Failed to copy');
    }
  };
  
  const openModal = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (Date.now() - lastClosedRef.current < 400) {
      return;
    }
    lastOpenedRef.current = Date.now();
    setIsOpen(true);
  };

  return (
    <>
      {renderTrigger ? renderTrigger(openModal) : (
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={openModal}
          className="flex items-center gap-2 px-4 py-2 bg-white/10 hover:bg-white/20 rounded-[14px]"
        >
          <Share2 className="w-4 h-4" />
          {t('common.share')}
        </motion.button>
      )}

      <ReusableModal isOpen={isOpen} onClose={handleClose} title={t('share.title')} className="max-w-md">
        
        <div className="flex flex-col space-y-4">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={shareOnFacebook}
            className="flex items-center gap-4 p-4 hover:bg-white/10 rounded-xl transition-colors"
          >
            <Facebook className="text-[#1877F2]" size={24} />
            <span className="text-white font-medium">Facebook</span>
          </motion.button>
          
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={shareOnTwitter}
            className="flex items-center gap-4 p-4 hover:bg-white/10 rounded-xl transition-colors"
          >
            <Twitter className="text-[#1DA1F2]" size={24} />
            <span className="text-white font-medium">Twitter</span>
          </motion.button>
          
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={copyToClipboard}
            className="flex items-center gap-4 p-4 hover:bg-white/10 rounded-xl transition-colors"
          >
            {copySuccess ? (
              <Check className="text-green-500" size={24} />
            ) : (
              <LinkIcon className="text-gray-300" size={24} />
            )}
            <span className="text-white font-medium">{copySuccess ? t('common.copied') : t('share.copyLink')}</span>
          </motion.button>
        </div>
      </ReusableModal>
    </>
  );
};

export default ShareButtons;
