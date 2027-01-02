import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { Bell, Calendar, Clock } from 'lucide-react';
import { AlertMenuProps, NotifyBeforeDays } from '../types/alerts';
import ReusableModal from '@/components/ui/reusable-modal';
import { Button } from '@/components/ui/button';

/** Choix exclusif de la fenêtre d'alerte (délai, sortie d'un film). */
export const AlertOption = ({ name, selected, onSelect, label, hint }: {
  name: string; selected: boolean; onSelect: () => void; label: string; hint: string;
}) => (
  <motion.label
    className={`flex items-center p-4 rounded-xl border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-white ${selected
      ? 'border-red-600 bg-red-600 [&_*]:text-white'
      : 'border-white/10 hover:border-white/20 hover:bg-white/5'
      }`}
    whileHover={{ scale: 1.02 }}
    whileTap={{ scale: 0.98 }}
    onClick={(e) => e.stopPropagation()}
  >
    <input type="radio" name={name} checked={selected} onChange={onSelect} className="sr-only" />
    <div className={`w-4 h-4 rounded-full border-2 mr-3 flex items-center justify-center ${selected
      ? 'border-white bg-white/20'
      : 'border-gray-500'
      }`}>
      {selected && (
        <div className="w-2 h-2 bg-white rounded-full" />
      )}
    </div>
    <div className="flex-1">
      <div className="text-white font-medium">{label}</div>
      <div className="text-sm text-gray-400">{hint}</div>
    </div>
  </motion.label>
);

const AlertMenu: React.FC<React.PropsWithChildren<AlertMenuProps>> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  detail,
  airDate,
  delays,
  children
}) => {
  const { t, i18n } = useTranslation();
  const [selectedDays, setSelectedDays] = useState<NotifyBeforeDays>(1);
  const [showAllOptions, setShowAllOptions] = useState(false);

  // Reset selection when menu opens
  useEffect(() => {
    if (isOpen) {
      setSelectedDays(1);
      setShowAllOptions(false);
    }
  }, [isOpen]);

  const handleConfirm = () => {
    onConfirm(selectedDays);
  };

  const formatAirDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString(i18n.language, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  const getNotificationText = (days: NotifyBeforeDays) => (
    days === 0 ? t('alerts.onReleaseDay') : t('alerts.daysBeforeRelease', { count: days })
  );

  return (
    <ReusableModal
      isOpen={isOpen}
      onClose={onClose}
      title={<><Bell className="w-5 h-5 text-red-400" aria-hidden="true" />{t('alerts.createAlert')}</>}
      className="max-w-md"
    >
      {/* Content */}
      <div>
        {/* Titre attendu et date */}
        <div className="mb-6 p-4 bg-white/5 rounded-xl border border-white/10">
          <h3 className="font-semibold text-white mb-2">{title}</h3>
          <div className="text-sm text-gray-300 space-y-1">
            {detail && <div>{detail}</div>}
            <div className="flex items-center gap-2 text-gray-400">
              <Calendar className="w-4 h-4" />
              <span>{airDate ? t('alerts.airsOn', { date: formatAirDate(airDate) }) : t('alerts.dateUnknown')}</span>
            </div>
          </div>
        </div>

        {children}

        {/* Notification Options */}
        <div className="mb-6">
          <h4 className="text-white font-medium mb-4 flex items-center gap-2">
            <Clock className="w-4 h-4" />
            {t('alerts.whenNotify')}
          </h4>

          <div className="space-y-3">
            {/* Show first 3 options (0, 1, 2 days) by default */}
            {(delays ?? (showAllOptions
              ? [0, 1, 2, 3, 4, 5, 6, 7]
              : [0, 1, 2]
            )).map((days) => (
              <AlertOption
                key={days}
                name="notifyDays"
                selected={selectedDays === days}
                onSelect={() => setSelectedDays(days as NotifyBeforeDays)}
                label={days === 0 ? t('alerts.sameDay') : t('alerts.daysBefore', { count: days })}
                hint={t('alerts.notifyText', { text: getNotificationText(days as NotifyBeforeDays) })}
              />
            ))}

            {/* Show more/less button */}
            {!delays && !showAllOptions && (
              <motion.button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowAllOptions(true);
                }}
                className="w-full p-3 mt-3 border border-gray-600 hover:border-gray-500 rounded-xl text-gray-400 hover:text-white transition-colors text-sm"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                {t('alerts.showMoreOptions')}
              </motion.button>
            )}

            {!delays && showAllOptions && (
              <motion.button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowAllOptions(false);
                }}
                className="w-full p-3 mt-3 border border-gray-600 hover:border-gray-500 rounded-xl text-gray-400 hover:text-white transition-colors text-sm"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                {t('alerts.showLessOptions')}
              </motion.button>
            )}
          </div>
        </div>

      </div>

      {/* Actions */}
      <div className="pt-6 border-t border-white/10">
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }}
          >
            {t('common.cancel')}
          </Button>
          <Button
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleConfirm();
            }}
          >
            {t('alerts.confirm')}
          </Button>
        </div>
      </div>
    </ReusableModal>
  );
};

export default AlertMenu;
