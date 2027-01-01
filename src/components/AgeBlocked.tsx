import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { DetailsButton } from './details/DetailsButton';

interface AgeBlockedProps {
  title: string;
  description: string;
  /** Âge pas vérifié, faute de réponse : « Réessayer » remplace « Retour ». */
  onRetry?: () => void;
}

/** Écran qui remplace une page interdite au profil courant. Sans image : il remet lui-même la marge haute (`pt-20`). */
export function AgeBlocked({ title, description, onRetry }: AgeBlockedProps): JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Lien ouvert directement : aucune page précédente dans le site.
  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/'));
  return (
    <div className="flex min-h-screen items-center justify-center bg-black px-4 pb-10 pt-20">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-red-600/20">
          <Lock aria-hidden="true" className="h-10 w-10 text-red-500" />
        </div>
        <h2 className="mb-3 text-2xl font-bold text-white">{title}</h2>
        <p className="mb-6 text-white/60">{description}</p>
        <DetailsButton variant="primary" size="compact" onClick={onRetry ?? goBack}>
          {t(onRetry ? 'ageBlocked.retry' : 'details.goBack')}
        </DetailsButton>
      </div>
    </div>
  );
}
