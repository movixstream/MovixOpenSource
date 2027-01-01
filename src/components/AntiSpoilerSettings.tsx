import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, Shield, Image, FileText, Play, RotateCcw } from 'lucide-react';
import ReusableModal from '@/components/ui/reusable-modal';
import { Switch, SwitchMark } from '@/components/ui/switch';

export interface AntiSpoilerSettings {
  seasonImages: boolean;
  episodeNames: boolean;
  episodeImages: boolean;
  episodeOverviews: boolean;
  nextEpisodeInfo: boolean;
  enabled: boolean;
}

interface AntiSpoilerSettingsProps {
  isOpen: boolean;
  onClose: () => void;
  onSettingsChange: (settings: AntiSpoilerSettings) => void;
  currentSettings?: AntiSpoilerSettings;
}

const DEFAULT_SETTINGS: AntiSpoilerSettings = {
  seasonImages: false,
  episodeNames: false,
  episodeImages: false,
  episodeOverviews: false,
  nextEpisodeInfo: false,
  enabled: false,
};

// Component for individual setting options
const SettingOption: React.FC<{
  option: {
    key: keyof AntiSpoilerSettings;
    label: string;
    description: string;
    icon: any;
    color: string;
  };
  isEnabled: boolean;
  onToggle: (key: keyof AntiSpoilerSettings, value: boolean) => void;
}> = ({ option, isEnabled, onToggle }) => {
  const IconComponent = option.icon;
  
  const handleClick = () => {
    onToggle(option.key, !isEnabled);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isEnabled}
      className={`block w-full text-left p-4 rounded-xl border transition-colors ${
        isEnabled
          ? 'bg-gray-800/60 border-gray-600/60'
          : 'bg-gray-900/40 border-gray-700/40 hover:bg-gray-800/40'
      }`}
      onClick={handleClick}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <IconComponent className={`w-5 h-5 ${option.color}`} />
          <div>
            <h5 className="font-medium text-white">{option.label}</h5>
            <p className="text-sm text-gray-400">{option.description}</p>
          </div>
        </div>
        <SwitchMark checked={isEnabled} />
      </div>
    </button>
  );
};

// Component for quick action buttons
const QuickActionButton: React.FC<{
  onClick: () => void;
  icon: any;
  label: string;
  color: string;
}> = ({ onClick, icon: IconComponent, label, color }) => (
  <button
    onClick={onClick}
    className="flex items-center gap-2 px-4 py-2 bg-gray-800/60 hover:bg-gray-700/60 rounded-lg border border-gray-600/40 transition-colors"
  >
    <IconComponent className={`w-4 h-4 ${color}`} />
    <span className="text-sm text-gray-300">{label}</span>
  </button>
);

const AntiSpoilerSettingsModal: React.FC<AntiSpoilerSettingsProps> = ({
  isOpen,
  onClose,
  onSettingsChange,
  currentSettings
}) => {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<AntiSpoilerSettings>(currentSettings || DEFAULT_SETTINGS);

  const handleSettingChange = (key: keyof AntiSpoilerSettings, value: boolean) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  // Allumé la première fois : tout est coché, sinon rien ne serait caché.
  const handleMasterToggle = () => {
    setSettings(prev => {
      const enabled = !prev.enabled;
      const { enabled: _enabled, ...hidden } = prev;
      const empty = Object.values(hidden).every((value) => !value);
      return enabled && empty
        ? { seasonImages: true, episodeNames: true, episodeImages: true, episodeOverviews: true, nextEpisodeInfo: true, enabled }
        : { ...prev, enabled };
    });
  };

  const handleSave = () => {
    onSettingsChange(settings);
    onClose();
  };

  const handleReset = () => {
    setSettings(DEFAULT_SETTINGS);
  };

  const handleToggleAll = () => {
    setSettings(prev => {
      const allEnabled = Object.entries(prev).every(([key, value]) => 
        key === 'enabled' || value === true
      );
      
      const newSettings = { ...prev };
      Object.keys(newSettings).forEach(key => {
        if (key !== 'enabled') {
          (newSettings as any)[key] = !allEnabled;
        }
      });
      newSettings.enabled = !allEnabled;
      return newSettings;
    });
  };

  const settingsOptions = [
    {
      key: 'seasonImages' as keyof AntiSpoilerSettings,
      label: t('antiSpoiler.seasonImages'),
      description: t('antiSpoiler.seasonImagesDesc'),
      icon: Image,
      color: 'text-red-400'
    },
    {
      key: 'episodeNames' as keyof AntiSpoilerSettings,
      label: t('antiSpoiler.episodeNames'),
      description: t('antiSpoiler.episodeNamesDesc'),
      icon: Play,
      color: 'text-red-400'
    },
    {
      key: 'episodeImages' as keyof AntiSpoilerSettings,
      label: t('antiSpoiler.episodeImages'),
      description: t('antiSpoiler.episodeImagesDesc'),
      icon: Image,
      color: 'text-yellow-400'
    },
    {
      key: 'episodeOverviews' as keyof AntiSpoilerSettings,
      label: t('antiSpoiler.episodeOverviews'),
      description: t('antiSpoiler.episodeOverviewsDesc'),
      icon: FileText,
      color: 'text-red-400'
    },
    {
      key: 'nextEpisodeInfo' as keyof AntiSpoilerSettings,
      label: t('antiSpoiler.nextEpisodeInfo'),
      description: t('antiSpoiler.nextEpisodeInfoDesc'),
      icon: Eye,
      color: 'text-orange-400'
    }
  ];

  return (
    <ReusableModal isOpen={isOpen} onClose={onClose} title={t('antiSpoiler.title')}>
      {/* Master Toggle */}
      <div className="mb-6 p-4 bg-gradient-to-r from-red-900/20 to-orange-900/20 border border-red-500/30 rounded-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Shield className="w-5 h-5 text-red-400" />
            <div>
              <h4 className="font-semibold text-white">{t('antiSpoiler.masterToggleTitle')}</h4>
              <p className="text-sm text-gray-400">{t('antiSpoiler.masterToggleDescription')}</p>
            </div>
          </div>
          <Switch
            checked={settings.enabled}
            onCheckedChange={handleMasterToggle}
            aria-label={t('antiSpoiler.masterToggleTitle')}
          />
        </div>
      </div>

      {/* Quick Actions */}
      <div className="flex gap-2 mb-6">
        <QuickActionButton
          onClick={handleToggleAll}
          icon={Shield}
          label={t('antiSpoiler.enableAll')}
          color="text-red-400"
        />
        <QuickActionButton
          onClick={handleReset}
          icon={RotateCcw}
          label={t('antiSpoiler.reset')}
          color="text-orange-400"
        />
      </div>

          {/* Settings Options */}
          <div className="space-y-3">
            {settingsOptions.map((option) => (
              <SettingOption
                key={option.key}
                option={option}
                isEnabled={settings[option.key]}
                onToggle={handleSettingChange}
              />
            ))}
          </div>

          {/* Footer */}
          <div className="flex gap-3 mt-6 pt-6 border-t border-gray-700">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-3 bg-gray-600/20 border border-gray-500/30 text-gray-300 rounded-xl hover:bg-gray-600/30 transition-colors"
            >
              {t('common.cancel')}
            </button>
            <button
              onClick={handleSave}
              className="flex-1 px-4 py-3 bg-red-600 text-white rounded-[14px] hover:bg-red-700 transition-colors font-medium"
            >
              {t('common.save')}
            </button>
          </div>
    </ReusableModal>
  );
};

export default AntiSpoilerSettingsModal;