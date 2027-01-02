import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import ReusableModal from '@/components/ui/reusable-modal';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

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
        <Input
          type="text"
          value={listName}
          onChange={(e) => setListName(e.target.value)}
          placeholder={t('lists.listNamePlaceholder')}
          maxLength={100}
          className="h-12"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!listName.trim()}>
            {t('lists.create')}
          </Button>
        </div>
      </form>
    </ReusableModal>
  );
};

export default NewListModal;
