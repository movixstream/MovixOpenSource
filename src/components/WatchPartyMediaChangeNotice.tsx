import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { pendingMediaChangeRoom, returnToRoom } from '../utils/watchPartyMediaChange';

const TOAST_ID = 'watchparty-media-change';

// L'hôte d'une watch party est sur une page de lecture pour choisir le prochain
// contenu. Le lecteur Movix le renvoie au salon dès qu'une source se lance ; une
// source intégrée (iframe) ne le peut pas, d'où ce rappel et le retour au salon.
const WatchPartyMediaChangeNotice: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname, state } = useLocation();

  useEffect(() => {
    const roomId = pathname.startsWith('/watch/') ? pendingMediaChangeRoom() : null;
    if (!roomId) {
      toast.dismiss(TOAST_ID);
      return;
    }
    toast(t('watchParty.mediaChangeHint'), {
      id: TOAST_ID,
      duration: Infinity,
      action: {
        label: t('watchParty.backToRoom'),
        onClick: () => returnToRoom(navigate, roomId, state),
      },
    });
  }, [pathname, state, t, navigate]);

  return null;
};

export default WatchPartyMediaChangeNotice;
