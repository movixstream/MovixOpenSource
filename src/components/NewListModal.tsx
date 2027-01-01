import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import ReusableModal from '@/components/ui/reusable-modal';

interface NewListModalProps {
  onClose: () => void;
  onCreateList: (name: string) => void;
}

const NewListModal: React.FC<NewListModalProps> = ({ onClose, onCreateList }) => {
  const { t } = useTranslation();
  const [listName, setListName] = useState('');
  const [isClosing, setIsClosing] = useState(false);

  const handleClose = () => {
    setIsClosing(true);
    setTimeout(() => {
      onClose();
      setIsClosing(false);
    }, 300);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (listName.trim()) {
      onCreateList(listName.trim());
    }
  };

  return (
    <ReusableModal isOpen={!isClosing} onClose={handleClose} title={t('lists.createNewList')} className="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          value={listName}
          onChange={(e) => setListName(e.target.value)}
          placeholder={t('lists.listNamePlaceholder')}
          maxLength={100}
          className="w-full p-3 bg-gray-700 rounded-xl text-white placeholder-gray-400 focus:ring-2 focus:ring-white outline-none transition-colors border border-gray-600"
          autoFocus
        />
        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 bg-gray-600 hover:bg-gray-700 text-white rounded-xl transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-[14px] transition-colors"
            disabled={!listName.trim()}
          >
            {t('lists.create')}
          </button>
        </div>
      </form>
    </ReusableModal>
  );
};

export default NewListModal;
