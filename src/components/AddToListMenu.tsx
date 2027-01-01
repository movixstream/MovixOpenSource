import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import ReusableModal from '@/components/ui/reusable-modal';

interface ListItem {
  id: number | string;
  type: string;
}

interface CustomList {
  id: number | string;
  name: string;
  items?: ListItem[];
  createdAt?: string;
}

interface AddToListMenuProps {
  mediaId: number;
  mediaType: 'movie' | 'tv' | 'collection';
  title: string;
  posterPath: string;
  onClose: () => void;
  movieCount?: number; // Nombre de films dans la collection
}

const AddToListMenu: React.FC<AddToListMenuProps> = ({
  mediaId,
  mediaType,
  title,
  posterPath,
  onClose,
  movieCount
}) => {
  const { t } = useTranslation();
  const [lists, setLists] = useState<CustomList[]>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    const savedLists = JSON.parse(localStorage.getItem('custom_lists') || '[]');
    setLists(savedLists);
  }, []);

  const handleClose = () => {
    setIsClosing(true);
    setTimeout(() => {
      onClose();
      setIsClosing(false);
    }, 300);
  };

  const save = (next: CustomList[]) => {
    localStorage.setItem('custom_lists', JSON.stringify(next));
    setLists(next);
  };
  const newItem = () => ({ id: mediaId, type: mediaType, title, poster_path: posterPath, addedAt: new Date().toISOString() });
  // Les anciennes listes gardent parfois l'identifiant en texte.
  const isThisMedia = (item: ListItem) => Number(item.id) === Number(mediaId) && item.type === mediaType;
  const isInList = (list: CustomList) => (list.items ?? []).some(isThisMedia);

  const toggleList = (listId: string | number) => save(lists.map((list) => {
    if (list.id !== listId) return list;
    const items = list.items ?? [];
    return { ...list, items: isInList(list) ? items.filter((item) => !isThisMedia(item)) : [newItem(), ...items] };
  }));

  const createList = (name: string) => save([
    ...lists,
    { id: Date.now().toString(), name, items: [newItem()], createdAt: new Date().toISOString() },
  ]);

  const handleCreateList = () => {
    if (!newListName.trim()) return;
    createList(newListName.trim());
    setNewListName('');
    setShowCreateForm(false);
  };

  return (
    <>
    <ReusableModal isOpen={!isClosing} onClose={handleClose} title={t('lists.addToList')} className="max-w-md">
      
      {/* Bouton spécial pour créer une liste avec le nom de la collection */}
      {mediaType === 'collection' && !lists.some(list => list.name === title) && (
        <Button className="mb-4 w-full" onClick={() => createList(title)}>
          <FolderPlus className="w-4 h-4" />
          {t('lists.createListNamed', { name: title })}
          {!!movieCount && <span className="text-sm opacity-75">({movieCount} {t('lists.movies')})</span>}
        </Button>
      )}
      
      {lists.length === 0 ? (
        <div className="text-center py-8">
          <FolderPlus className="w-16 h-16 text-gray-400 mx-auto mb-4" />
          <p className="text-gray-400 mb-4">{t('lists.noLists')}</p>
          <button
            onClick={() => setShowCreateForm(true)}
            className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-[14px] transition-colors"
          >
            {t('lists.createFirstList')}
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {lists.map(list => (
              <label
                key={list.id}
                className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl p-3 transition-colors hover:bg-white/10"
              >
                <span className="min-w-0 truncate">{list.name}</span>
                <Checkbox checked={isInList(list)} onCheckedChange={() => toggleList(list.id)} aria-label={list.name} />
              </label>
            ))}
          </div>
          
          <div className="mt-4 pt-4 border-t border-gray-700">
            <button
              onClick={() => setShowCreateForm(true)}
              className="w-full flex items-center justify-center gap-2 bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-lg transition-colors"
            >
              <FolderPlus className="w-4 h-4" />
              {t('lists.createNewList')}
            </button>
            <Button className="mt-3 w-full" onClick={handleClose}>{t('common.done')}</Button>
          </div>
        </>
      )}
    </ReusableModal>

    <ReusableModal isOpen={showCreateForm} onClose={() => setShowCreateForm(false)} title={t('lists.createNewList')} className="max-w-sm">
      <input
        type="text"
        value={newListName}
        onChange={(e) => setNewListName(e.target.value)}
        placeholder={t('lists.listName')}
        maxLength={100}
        className="w-full p-3 bg-white/10 rounded-xl mb-4 text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-white border border-gray-600"
        autoFocus
      />
      <div className="flex gap-3">
        <button
          onClick={() => setShowCreateForm(false)}
          className="flex-1 bg-gray-600 hover:bg-gray-500 text-white px-4 py-2 rounded-xl transition-colors"
        >
          {t('common.cancel')}
        </button>
        <button
          onClick={handleCreateList}
          disabled={!newListName.trim()}
          className="flex-1 bg-red-600 hover:bg-red-700 disabled:bg-gray-600 text-white px-4 py-2 rounded-[14px] transition-colors"
        >
          {t('lists.create')}
        </button>
      </div>
    </ReusableModal>
    </>
  );
};

export default AddToListMenu;
