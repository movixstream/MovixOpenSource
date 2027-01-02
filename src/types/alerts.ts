export interface EpisodeAlert {
  id: string; // Unique identifier for the alert
  showId: string; // TMDB ID of the TV show
  showName: string; // Name of the TV show
  season: number; // Season number
  episode: number; // Episode number
  episodeName?: string; // Optional episode name
  airDate: string; // ISO string of the air date
  notifyBeforeDays: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7; // Days before air date to notify
  createdAt: string; // ISO string of when the alert was created
  lastNotified?: string; // ISO string of when the alert was last shown
  dismissed?: boolean; // Whether the user dismissed the alert permanently
}

/** Sortie attendue d'un film. */
export type MovieAlertRelease = 'home' | 'cinema';

/** Alerte d'un film (clé `movieReleaseAlerts`), une par film. */
export interface MovieAlert {
  id: string; // `movie_<movieId>`
  movieId: number;
  title: string;
  release: MovieAlertRelease;
  /** Jour AAAA-MM-JJ ; null : pas encore de date, l'alerte attend. */
  airDate: string | null;
  notifyBeforeDays: NotifyBeforeDays;
  createdAt: string;
  lastNotified?: string;
  dismissed?: boolean;
}

/** Prochain épisode daté d'une série. */
export interface NextEpisode {
  season: number;
  episode: number;
  /** Jour AAAA-MM-JJ. */
  airDate: string;
}

/** Alerte de toute une série (clé `showReleaseAlerts`) : chaque nouvel épisode, tant qu'on ne la retire pas. */
export interface ShowAlert {
  id: `show_${string}`;
  showId: string;
  showName: string;
  /** Prochain épisode ; null tous les trois : pas encore de date, l'alerte attend. */
  season: number | null;
  episode: number | null;
  airDate: string | null;
  notifyBeforeDays: NotifyBeforeDays;
  createdAt: string;
  lastNotified?: string;
  dismissed?: boolean;
}

export type ReleaseAlert = EpisodeAlert | MovieAlert | ShowAlert;

export interface AlertStorage {
  [alertId: string]: EpisodeAlert;
}

export interface NotificationData {
  id: string;
  /** Fiche du titre, ouverte par le bouton de la notification. */
  path: string;
  isMovie: boolean;
  title: string;
  airDate: string;
  daysUntilAir: number;
  message: string;
}

export interface AlertCheckResult {
  alertsToShow: NotificationData[];
  alertsToRemove: string[]; // IDs of alerts that have passed their air date
}

export type NotifyBeforeDays = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface AlertMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (notifyBeforeDays: NotifyBeforeDays) => void;
  title: string;
  /** Épisode attendu, sous le titre. */
  detail?: string;
  /** null : pas encore de date. */
  airDate: string | null;
  /** Délais proposés ; sans eux, trois puis les huit. */
  delays?: NotifyBeforeDays[];
}

export interface AlertButtonProps {
  showId: string;
  showName: string;
  season: number;
  episode: number;
  episodeName?: string;
  airDate: string;
  className?: string;
}

export interface NotificationToastProps {
  notification: NotificationData;
  /** Nombre d'autres sorties annoncées en même temps. */
  others: number;
  onDismiss: () => void;
  onGoToShow: () => void;
  onRemindLater: () => void;
}
