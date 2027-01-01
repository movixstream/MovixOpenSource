import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useProfile } from '../context/ProfileContext';
import { useParentalCode } from '../context/ParentalCodeContext';
import { manageLocked } from '../utils/parentalCode';
import AvatarSelector from '../components/AvatarSelector';
import { Edit, Crown, Plus, ShieldCheck } from 'lucide-react';
import ReusableModal from '@/components/ui/reusable-modal';
import ConfirmDialog from '@/components/ui/confirm-dialog';
import { Select } from '@/components/ui/select';
import ParentalCodePanel from '../components/ParentalCodePanel';

/** Sous une limite, le code est demandé avant de montrer les profils : sinon un enfant change ceux des autres. */
const ProfileManagement: React.FC = () => {
  const navigate = useNavigate();
  const { ageLimit } = useProfile();
  const { hasCode, askCode } = useParentalCode();
  const [unlocked, setUnlocked] = useState(false);
  const locked = !unlocked && manageLocked(hasCode, ageLimit);

  useEffect(() => {
    if (!locked) return undefined;
    let left = false;
    void askCode().then((code) => {
      if (left) return;
      if (code !== null) setUnlocked(true);
      else if (window.history.state?.idx > 0) navigate(-1);
      else navigate('/');
    });
    return () => { left = true; };
  }, [locked, askCode, navigate]);

  return locked ? <div className="min-h-screen bg-black" /> : <ProfileManagementPage />;
};

const ProfileManagementPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { profiles, currentProfile, updateProfile, deleteProfile, createProfile, isLoading } = useProfile();

  // Unified modal state
  const [showModal, setShowModal] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [modalName, setModalName] = useState('');
  const [modalAvatar, setModalAvatar] = useState('');
  const [modalAgeRestriction, setModalAgeRestriction] = useState(0);

  const [showAvatarSelector, setShowAvatarSelector] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
  const [isFading, setIsFading] = useState(false);

  const ageRestrictionOptions = [
    { value: '0', label: t('profile.noRestriction'), icon: <ShieldCheck aria-hidden="true" className="size-4 text-green-400" /> },
    { value: '7', label: '7+', icon: <ShieldCheck aria-hidden="true" className="size-4 text-lime-400" /> },
    { value: '12', label: '12+', icon: <ShieldCheck aria-hidden="true" className="size-4 text-yellow-400" /> },
    { value: '16', label: '16+', icon: <ShieldCheck aria-hidden="true" className="size-4 text-orange-400" /> },
    { value: '18', label: '18+', icon: <ShieldCheck aria-hidden="true" className="size-4 text-red-400" /> },
  ];

  // Open modal for editing
  const handleEditProfile = (profileId: string, currentName: string, currentAvatar: string, currentAgeRestriction?: number) => {
    setIsCreating(false);
    setEditingProfileId(profileId);
    setModalName(currentName);
    setModalAvatar(currentAvatar);
    setModalAgeRestriction(currentAgeRestriction ?? 0);
    setShowModal(true);
  };

  // Open modal for creating
  const handleOpenCreate = () => {
    setIsCreating(true);
    setEditingProfileId(null);
    setModalName('');
    setModalAvatar('');
    setModalAgeRestriction(0);
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingProfileId(null);
    setIsCreating(false);
    setModalName('');
    setModalAvatar('');
    setModalAgeRestriction(0);
  };

  const handleSave = async () => {
    // Session expirée (« No auth token ») ou réseau coupé : on le dit, et la
    // fenêtre reste ouverte (GlitchTip 8707181, 8667375).
    try {
      if (isCreating) {
        if (modalName.trim() && modalAvatar) {
          if (await createProfile(modalName.trim(), modalAvatar, modalAgeRestriction)) handleCloseModal();
        }
      } else if (editingProfileId && modalName.trim()) {
        if (await updateProfile(editingProfileId, { name: modalName.trim(), avatar: modalAvatar, ageRestriction: modalAgeRestriction })) handleCloseModal();
      }
    } catch {
      toast.error(t('profilePage.header.saveError', 'Impossible d’enregistrer pour l’instant. Réessaie dans un moment.'));
    }
  };

  const handleDeleteProfile = (profileId: string) => {
    if (profileId === currentProfile?.id) {
      toast.error(t('profile.deleteCurrent'));
      return;
    }
    setShowDeleteConfirm(profileId);
  };

  const confirmDeleteProfile = async () => {
    if (showDeleteConfirm) {
      await deleteProfile(showDeleteConfirm);
      setShowDeleteConfirm(null);
    }
  };

  const handleBackToSelection = () => {
    setIsFading(true);
    setTimeout(() => {
      navigate('/profile-selection');
    }, 500);
  };

  const handleAvatarSelect = (avatarUrl: string) => {
    setModalAvatar(avatarUrl);
    setShowAvatarSelector(false);
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 z-50 bg-black text-white flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-white mx-auto mb-4"></div>
          <p>{t('profile.loadingProfiles')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black text-white flex flex-col items-center overflow-y-auto py-16">
      <AnimatePresence mode="wait">
        {!isFading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
            className="my-auto w-full max-w-6xl px-4"
          >
            {/* Header */}
            <div className="text-center mb-6 xs:mb-8 sm:mb-12">
              <h1 className="text-2xl xs:text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-2 xs:mb-4">
                {t('profile.manageProfiles')}
              </h1>
            </div>

            {/* Profiles Grid */}
            <div className="flex flex-wrap justify-center gap-4 xs:gap-6 sm:gap-8 md:gap-12 mb-8 sm:mb-12">
              {profiles.map((profile) => (
                <motion.div
                  key={profile.id}
                  whileHover={{ scale: 1.02 }}
                  className="flex flex-col items-center group"
                >
                  <div className="relative group">
                    <div className="w-20 h-20 xs:w-24 xs:h-24 sm:w-28 sm:h-28 md:w-32 md:h-32 lg:w-36 lg:h-36 xl:w-40 xl:h-40 rounded-lg overflow-hidden ring-2 xs:ring-4 ring-transparent group-hover:ring-red-600 transition-all duration-300">
                      <img
                        src={profile.avatar}
                        alt={profile.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    {/* Icône profil par défaut */}
                    {profile.isDefault && (
                      <div className="absolute -top-0.5 -right-0.5 xs:-top-1 xs:-right-1 bg-yellow-500 rounded-full p-0.5 xs:p-1 z-10">
                        <Crown className="w-2.5 h-2.5 xs:w-3 xs:h-3 text-white" />
                      </div>
                    )}

                    {/* Badge restriction d'âge */}
                    {(profile.ageRestriction ?? 0) > 0 && (
                      <div className="absolute -bottom-0.5 -right-0.5 xs:-bottom-1 xs:-right-1 bg-red-600 rounded-full px-1 xs:px-1.5 py-0.5 z-10 flex items-center gap-0.5">
                        <ShieldCheck className="w-2 h-2 xs:w-2.5 xs:h-2.5 text-white" />
                        <span className="text-[8px] xs:text-[10px] font-bold text-white">{profile.ageRestriction}+</span>
                      </div>
                    )}

                    {/* Overlay avec icône de crayon - toujours visible */}
                    <div
                      className="absolute inset-0 bg-black/60 flex items-center justify-center rounded-lg cursor-pointer"
                      onClick={() => handleEditProfile(profile.id, profile.name, profile.avatar, profile.ageRestriction)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (profiles.length > 1) {
                          handleDeleteProfile(profile.id);
                        }
                      }}
                      title={t('profilePage.editDeleteTooltip')}
                    >
                      <Edit className="w-4 h-4 xs:w-5 xs:h-5 sm:w-6 sm:h-6 text-white" />
                    </div>
                  </div>

                  <div className="mt-2 xs:mt-3 sm:mt-4 w-full max-w-xs">
                    <p className="text-sm xs:text-base sm:text-lg md:text-xl text-gray-300 group-hover:text-white transition-colors text-center">
                      {profile.name}
                    </p>
                    {/* Afficher la restriction d'âge sous le nom */}
                    {(profile.ageRestriction ?? 0) > 0 && (
                      <p className="text-[10px] xs:text-xs text-red-400 text-center mt-0.5 flex items-center justify-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        {profile.ageRestriction}+
                      </p>
                    )}
                  </div>
                </motion.div>
              ))}

              {/* Add Profile Button */}
              {profiles.length < 5 && (
                <motion.div
                  whileHover={{ scale: 1.02 }}
                  className="flex flex-col items-center group"
                >
                  <div className="relative">
                    <div className="w-20 h-20 xs:w-24 xs:h-24 sm:w-28 sm:h-28 md:w-32 md:h-32 lg:w-36 lg:h-36 xl:w-40 xl:h-40 rounded-lg border-2 border-dashed border-gray-600 flex items-center justify-center group-hover:border-red-600 transition-colors cursor-pointer"
                      onClick={handleOpenCreate}
                    >
                      <Plus className="w-6 h-6 xs:w-8 xs:h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 text-gray-400 group-hover:text-red-600 transition-colors" />
                    </div>
                  </div>

                  <div className="mt-2 xs:mt-3 sm:mt-4 w-full max-w-xs">
                    <p className="text-sm xs:text-base sm:text-lg md:text-xl text-gray-300 group-hover:text-white transition-colors text-center">
                      {t('profile.addProfile')}
                    </p>
                  </div>
                </motion.div>
              )}
            </div>

            <ParentalCodePanel />

            {/* Done Button */}
            <div className="text-center">
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={handleBackToSelection}
                className="px-8 py-3 bg-white text-black rounded-lg hover:bg-gray-200 transition-colors font-medium"
              >
                {t('common.done')}
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={showDeleteConfirm !== null}
        title={t('profile.deleteProfile')}
        message={t('profile.deleteProfileWarning')}
        confirmLabel={t('common.delete')}
        variant="destructive"
        onConfirm={confirmDeleteProfile}
        onCancel={() => setShowDeleteConfirm(null)}
      />

      {/* Unified Create/Edit Profile Modal */}
      <ReusableModal
        isOpen={showModal}
        onClose={handleCloseModal}
        title={isCreating ? t('profile.createProfile') : t('profile.editProfile')}
        className="max-w-md"
      >
        <div className="space-y-4 sm:space-y-6">
          {/* Avatar section with big badges */}
          <div className="flex flex-col items-center">
            <label className="block text-sm font-medium text-gray-300 mb-3">
              {t('profile.profilePhoto')}
            </label>
            <div className="relative">
              <motion.div
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                className="w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden cursor-pointer border-2 border-gray-600 hover:border-red-600 transition-colors"
                onClick={() => setShowAvatarSelector(true)}
              >
                {modalAvatar ? (
                  <img
                    src={modalAvatar}
                    alt={t('profile.selectedAvatar')}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gray-700 flex items-center justify-center">
                    <svg className="w-10 h-10 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                    </svg>
                  </div>
                )}
              </motion.div>

              {/* Big crown badge for default profile */}
              {!isCreating && editingProfileId && profiles.find(p => p.id === editingProfileId)?.isDefault && (
                <div className="absolute -top-2 -right-2 bg-yellow-500 rounded-full p-2 shadow-lg shadow-yellow-500/40">
                  <Crown className="w-6 h-6 text-white" />
                </div>
              )}

              {/* Big age restriction badge */}
              {modalAgeRestriction > 0 && (
                <div className="absolute -bottom-2 -right-2 bg-red-600 rounded-full px-2.5 py-1 z-10 flex items-center gap-1 shadow-lg shadow-red-600/40">
                  <ShieldCheck className="w-4 h-4 text-white" />
                  <span className="text-sm font-bold text-white">{modalAgeRestriction}+</span>
                </div>
              )}
            </div>
          </div>

          {/* Nom d'utilisateur */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              {t('profile.username')}
            </label>
            <input
              type="text"
              value={modalName}
              onChange={(e) => setModalName(e.target.value)}
              placeholder={t('profile.enterName')}
              className="w-full p-3 bg-gray-800 rounded-lg text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-white"
              maxLength={20}
            />
          </div>

          {/* Restriction d'âge */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              {t('profile.ageRestriction')}
            </label>
            <Select
              aria-label={t('profile.ageRestriction')}
              value={String(modalAgeRestriction)}
              options={ageRestrictionOptions}
              onChange={(value) => setModalAgeRestriction(Number(value))}
            />
            <p className="text-xs text-gray-500 mt-1">{t('profile.ageRestrictionDesc')}</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 mt-6">
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={handleCloseModal}
            className="flex-1 px-4 py-2 border border-gray-600 rounded-lg hover:border-white transition-colors"
          >
            {t('common.cancel')}
          </motion.button>
          {!isCreating && (
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                if (!editingProfileId || profiles.length <= 1) return;
                if (editingProfileId !== currentProfile?.id) setShowModal(false);
                handleDeleteProfile(editingProfileId);
              }}
              disabled={profiles.length === 1}
              className="flex-1 px-4 py-2 border border-red-600 rounded-lg hover:border-red-500 disabled:border-gray-600 disabled:cursor-not-allowed transition-colors"
            >
              {t('common.delete')}
            </motion.button>
          )}
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={handleSave}
            disabled={!modalName.trim() || (!modalAvatar && isCreating)}
            className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 disabled:bg-gray-600 text-white rounded-[14px] transition-colors"
          >
            {isCreating ? t('common.create') : t('common.save')}
          </motion.button>
        </div>
      </ReusableModal>

      {/* Avatar Selector */}
      <AvatarSelector
        isOpen={showAvatarSelector}
        onClose={() => setShowAvatarSelector(false)}
        onAvatarSelect={handleAvatarSelect}
        currentAvatar={modalAvatar}
      />
    </div>
  );
};

export default ProfileManagement;
