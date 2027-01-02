// A part du service : l'appli LG reprend la regle de saut, sans axios ni les reglages du site.
import type { ProviderId, SegmentKind } from '../utils/skipSegmentPrefs';

export interface SegmentCandidate {
  source: ProviderId;
  start: number;
  end: number;
  confidence: number;
  /** Qualite du recalage quand le fournisseur sait le faire (`exact`, `shifted`). */
  match?: string | null;
}

export interface MediaSegment {
  type: SegmentKind;
  /** Secondes, deja validees contre la duree transmise a l'appel. */
  start: number;
  end: number;
  /** 0–1, majoree quand plusieurs fournisseurs s'accordent. */
  confidence: number;
  /** Part des fournisseurs ayant repondu qui s'accordent sur ce segment. */
  agreement: number;
  sourceCount: number;
  sources: ProviderId[];
  /** Fournisseur ayant servi de reference pour les bornes. */
  source: ProviderId;
  match?: string | null;
  /** Detail de chaque proposition, pour le recalcul cote client. */
  candidates: SegmentCandidate[];
}

/**
 * Proposition deposee depuis le studio du lecteur.
 *
 * Tout est en millisecondes : c'est la resolution a laquelle le studio laisse
 * regler les bornes, et repasser en secondes ici jetterait ce travail.
 */
export interface CommunitySubmission {
  id: string;
  type: SegmentKind;
  startMs: number;
  endMs: number;
  /** Duree du flux sur lequel le releve a ete fait. */
  referenceDurationMs: number;
  votesUp: number;
  votesDown: number;
  /** Nombre de voix venant de l'equipe, comptees comme personnes. */
  staffVotes: number;
  score: number;
  /** `true` des que le score atteint le seuil d'adoption. */
  adopted: boolean;
  /** Voix manquantes avant l'adoption, deja calculees par le serveur. */
  scoreToAdoption: number;
  /**
   * Libelle d'auteur. Toujours `null` aujourd'hui : le serveur refuse de le
   * prendre depuis la requete, un libelle libre permettrait de se faire passer
   * pour l'equipe. Le champ reste pour une valeur derivee du compte.
   */
  authorLabel: string | null;
  isMine: boolean;
  myVote: -1 | 0 | 1;
  createdAt: string;
}
