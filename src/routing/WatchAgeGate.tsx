import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { AgeBlocked } from '../components/AgeBlocked';
import { DetailsAgeBlocked } from '../components/details/DetailsAgeBlocked';
import { useAgeLimit } from '../hooks/useAgeUnrestricted';
import { isContentAllowed } from '../utils/certificationUtils';
import { fetchAgeCertification, type AgeClassifiableMediaType } from '../utils/contentAgeFilter';
import { getTmdbId } from '../utils/idEncoder';
import { RouteProgressBar } from '../components/RouteProgressBar';

/**
 * Contrôle d'âge commun aux lecteurs. Profil limité : rien n'est monté avant la
 * vérification. Limite reçue pendant la lecture : la vidéo continue le temps de
 * vérifier, puis laisse place à l'écran « Contenu restreint » si besoin.
 */
export function WatchAgeGate({ mediaType, children }: { mediaType: AgeClassifiableMediaType; children: ReactNode }) {
  const { t } = useTranslation();
  const params = useParams<{ id?: string; tmdbid?: string }>();
  const id = getTmdbId(params.tmdbid ?? params.id ?? '');
  const limit = useAgeLimit();
  /** `certification` à `null` : TMDB n'a pas répondu. */
  const [checked, setChecked] = useState<{ id: string; certification: string | null } | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const answer = checked && checked.id === id ? checked : null;
  const allowed = limit <= 0 || (answer !== null && answer.certification !== null && isContentAllowed(answer.certification, limit));
  const pending = limit > 0 && answer === null;

  useEffect(() => {
    if (!pending || !id) return undefined;
    let cancelled = false;
    fetchAgeCertification(mediaType, id)
      .catch(() => null)
      .then((certification) => { if (!cancelled) setChecked({ id, certification }); });
    return () => { cancelled = true; };
  }, [pending, id, mediaType]);

  useEffect(() => {
    if (allowed) setPlayingId(id);
    else if (!pending) setPlayingId(null);
  }, [allowed, pending, id]);

  // Adresse illisible : la page dit elle-même son erreur.
  if (!id || allowed || (pending && playingId === id)) return <>{children}</>;
  if (!answer) return <RouteProgressBar />;
  if (answer.certification === null) {
    return (
      <AgeBlocked
        title={t('ageBlocked.uncheckedTitle')}
        description={t('ageBlocked.unchecked')}
        onRetry={() => setChecked(null)}
      />
    );
  }
  return <DetailsAgeBlocked certification={answer.certification} ageRestriction={limit} />;
}
