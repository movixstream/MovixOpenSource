import React, { useState, useMemo, useCallback, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { avatarCategories } from '../data/avatars';
import { platformAvatars, platforms } from '../data/new_avatars';
import ReusableModal from '@/components/ui/reusable-modal';

interface AvatarSelectorProps {
  isOpen: boolean;
  onClose: () => void;
  onAvatarSelect: (avatarUrl: string) => void;
  currentAvatar?: string;
}

// Memoized avatar button component for performance
const AvatarButton = memo(({
  avatar,
  index,
  isSelected,
  onClick
}: {
  avatar: string;
  index: number;
  isSelected: boolean;
  onClick: () => void;
}) => (
  <motion.button
    initial={{ opacity: 0, scale: 0.8 }}
    animate={{ opacity: 1, scale: 1 }}
    transition={{ duration: 0.15, delay: Math.min(index * 0.005, 0.2) }}
    onClick={onClick}
    whileHover={{ scale: 1.05 }}
    whileTap={{ scale: 0.95 }}
    className={`relative w-16 h-16 sm:w-18 sm:h-18 md:w-20 md:h-20 lg:w-22 lg:h-22 rounded-full ring-2 transition-all duration-200 ${isSelected
        ? 'ring-yellow-500'
        : 'ring-transparent hover:ring-red-600'
      }`}
  >
    <img
      src={avatar}
      alt={`Avatar ${index + 1}`}
      className="w-full h-full object-cover rounded-full"
      loading="lazy"
      decoding="async"
    />
    {isSelected && (
      <div className="absolute inset-0 bg-yellow-500/20 rounded-full flex items-center justify-center">
        <div className="w-6 h-6 bg-yellow-500 rounded-full flex items-center justify-center">
          <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
          </svg>
        </div>
      </div>
    )}
  </motion.button>
));

AvatarButton.displayName = 'AvatarButton';

const AvatarSelector: React.FC<AvatarSelectorProps> = ({
  isOpen,
  onClose,
  onAvatarSelect,
  currentAvatar
}) => {
  const { t } = useTranslation();
  const [selectedPlatform, setSelectedPlatform] = useState<string>(platforms[0] || 'Crunchyroll');

  // Memoized avatar click handler
  const handleAvatarClick = useCallback((avatarUrl: string) => {
    onAvatarSelect(avatarUrl);
    onClose();
  }, [onAvatarSelect, onClose]);

  // Memoize current categories to avoid recalculation
  const currentCategories = useMemo(() => {
    const isClassiques = selectedPlatform === 'Classiques';
    return isClassiques
      ? avatarCategories
      : (platformAvatars[selectedPlatform] || {});
  }, [selectedPlatform]);

  // Memoize platform list with Classiques
  const allPlatforms = useMemo(() => {
    const hasOldAvatars = Object.keys(avatarCategories).length > 0;
    return hasOldAvatars ? [...platforms, 'Classiques'] : platforms;
  }, []);

  return (
    <ReusableModal isOpen={isOpen} onClose={onClose} title={t('profile.selectAvatar')} className="max-w-5xl">
      {/* Platform Tabs */}
      <div className="flex gap-2 mb-4 flex-wrap justify-center flex-shrink-0">
        {allPlatforms.map((platform) => (
          <button
            key={platform}
            onClick={() => setSelectedPlatform(platform)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${selectedPlatform === platform
                ? 'bg-red-600 text-white border-red-500'
                : 'bg-gray-800/60 text-gray-300 border-gray-700 hover:bg-gray-800'
              }`}
          >
            {platform}
          </button>
        ))}
      </div>

      {/* Content with Categories */}
      <div className="relative max-h-[60vh] overflow-y-auto scrollbar-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={selectedPlatform}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="space-y-4"
          >
            {Object.entries(currentCategories).map(([category, avatars]) => (
              <div key={category} className="relative">
                {/* Sticky Category Title - higher z-index */}
                <h4 className="text-sm font-semibold text-gray-300 sticky top-0 bg-gray-900 py-2 z-20 border-b border-gray-800/50">
                  {category}
                </h4>

                {/* Avatar Grid - lower z-index */}
                <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 gap-3 justify-items-center py-3 relative z-0">
                  {(avatars as string[]).map((avatar: string, index: number) => (
                    <AvatarButton
                      key={`${avatar}-${index}`}
                      avatar={avatar}
                      index={index}
                      isSelected={currentAvatar === avatar}
                      onClick={() => handleAvatarClick(avatar)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </motion.div>
        </AnimatePresence>
      </div>
    </ReusableModal>
  );
};

export default memo(AvatarSelector);