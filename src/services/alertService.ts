import { MAIN_API } from '../config/runtime';
import { EpisodeAlert, AlertStorage, MovieAlert, MovieAlertRelease, NextEpisode, NotificationData, AlertCheckResult, NotifyBeforeDays, ReleaseAlert, ShowAlert } from '../types/alerts';
import i18n from '../i18n';
import { encodeId } from '../utils/idEncoder';
import { hasOwnAlert, isMovieAlert, isShowAlert, newShowAlert, readReleaseDates, type ReleaseDates, withReleaseDate } from '../utils/releaseAlerts';

const STORAGE_KEY = 'episodeReleaseAlerts';
// Clés à part : les anciennes versions des applis ne lisent que des épisodes dans la première.
const MOVIE_STORAGE_KEY = 'movieReleaseAlerts';
const SHOW_STORAGE_KEY = 'showReleaseAlerts';
const LAST_CHECK_KEY = 'episodeAlertsLastCheck';
const DEBUG_ALERT_LOGS = import.meta.env.VITE_DEBUG_ALERTS === 'true';

const debugAlertLog = (...args: unknown[]) => {
  if (!DEBUG_ALERT_LOGS) return;
  console.log(...args);
};

// Dates relues au plus une fois par heure.
const RELEASES_TTL_MS = 60 * 60 * 1000;
let releasesReadAt = 0;

/** Jours du calendrier entre aujourd'hui, à l'heure de la personne, et le jour de sortie, comme sur les télés. */
const daysUntil = (airDate: string, now: Date): number => (
  (Date.parse(airDate.slice(0, 10)) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000
);

export class AlertService {
  /**
   * Get all alerts from localStorage
   */
  static getAllAlerts(): AlertStorage {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      const alerts = stored ? JSON.parse(stored) : {};
      // Une liste vient de l'API OAuth : une alerte ajoutée dedans serait perdue à l'enregistrement.
      return Array.isArray(alerts) ? {} : alerts;
    } catch (error) {
      console.error('Error reading alerts from localStorage:', error);
      return {};
    }
  }

  /**
   * Save alerts to localStorage
   */
  static saveAlerts(alerts: AlertStorage): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(alerts));
    } catch (error) {
      console.error('Error saving alerts to localStorage:', error);
    }
  }

  private static read<T>(key: string): Record<string, T> {
    try {
      const alerts = JSON.parse(localStorage.getItem(key) || '{}');
      return alerts && typeof alerts === 'object' && !Array.isArray(alerts) ? alerts : {};
    } catch {
      return {};
    }
  }

  static getMovieAlerts(): Record<string, MovieAlert> {
    return this.read(MOVIE_STORAGE_KEY);
  }

  static getShowAlerts(): Record<string, ShowAlert> {
    return this.read(SHOW_STORAGE_KEY);
  }

  static addShowAlert(showId: number, showName: string, next: NextEpisode | null, notifyBeforeDays: NotifyBeforeDays): boolean {
    const alert = newShowAlert(showId, showName, next, notifyBeforeDays);
    return this.edit(alert.id, () => alert);
  }

  static getMovieAlert(movieId: number): MovieAlert | null {
    return this.getMovieAlerts()[`movie_${movieId}`] ?? null;
  }

  static addMovieAlert(movieId: number, title: string, release: MovieAlertRelease, airDate: string | null, notifyBeforeDays: NotifyBeforeDays): boolean {
    const id = `movie_${movieId}`;
    return this.edit(id, () => ({ id, movieId, title, release, airDate, notifyBeforeDays, createdAt: new Date().toISOString(), dismissed: false }));
  }

  /** Films, séries et épisodes ensemble. */
  static listAlerts(): ReleaseAlert[] {
    return [...Object.values(this.getAllAlerts()), ...Object.values(this.getMovieAlerts()), ...Object.values(this.getShowAlerts())];
  }

  /** Change une alerte ; `undefined` la retire. @returns faux si elle n'existe pas ou si le stockage refuse */
  private static edit(alertId: string, change: (alert: ReleaseAlert | undefined) => ReleaseAlert | undefined): boolean {
    const key = alertId.startsWith('movie_') ? MOVIE_STORAGE_KEY : isShowAlert({ id: alertId }) ? SHOW_STORAGE_KEY : STORAGE_KEY;
    const alerts = this.read<ReleaseAlert>(key);
    const next = change(alerts[alertId]);
    if (!next && !alerts[alertId]) return false;
    if (next) alerts[alertId] = next;
    else delete alerts[alertId];
    try {
      localStorage.setItem(key, JSON.stringify(alerts));
      return true;
    } catch (error) {
      console.error('Error saving alerts to localStorage:', error);
      return false;
    }
  }

  /**
   * Relit les dates sur le serveur : une sortie peut être repoussée après la pose de l'alerte.
   * @returns faux sans réponse : une alerte passée n'est alors pas retirée, sa date a pu changer
   */
  static async refreshReleaseDates(): Promise<boolean> {
    const alerts = this.listAlerts();
    if (alerts.length === 0 || Date.now() - releasesReadAt < RELEASES_TTL_MS) return true;
    let dates: ReleaseDates;
    try {
      dates = await readReleaseDates(alerts, async (path) => {
        const response = await fetch(`${MAIN_API}/${path}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      });
    } catch {
      return false;
    }
    releasesReadAt = Date.now();
    // Alertes relues : elles ont pu changer pendant l'appel.
    for (const alert of this.listAlerts()) {
      if (withReleaseDate(alert, dates) !== alert) this.edit(alert.id, (current) => current && withReleaseDate(current, dates));
    }
    return true;
  }

  /**
   * Generate a unique alert ID
   */
  static generateAlertId(showId: string, season: number, episode: number): string {
    return `${showId}_s${season}_e${episode}`;
  }

  /**
   * Add a new alert
   */
  static addAlert(
    showId: string,
    showName: string,
    season: number,
    episode: number,
    episodeName: string | undefined,
    airDate: string,
    notifyBeforeDays: NotifyBeforeDays
  ): boolean {
    try {
      const alerts = this.getAllAlerts();
      const alertId = this.generateAlertId(showId, season, episode);

      const newAlert: EpisodeAlert = {
        id: alertId,
        showId,
        showName,
        season,
        episode,
        episodeName,
        airDate,
        notifyBeforeDays,
        createdAt: new Date().toISOString(),
        dismissed: false
      };

      alerts[alertId] = newAlert;
      this.saveAlerts(alerts);
      return true;
    } catch (error) {
      console.error('Error adding alert:', error);
      return false;
    }
  }

  /**
   * Remove an alert
   */
  static removeAlert(alertId: string): boolean {
    return this.edit(alertId, () => undefined);
  }

  /**
   * Check if an alert exists for a specific episode
   */
  static hasAlert(showId: string, season: number, episode: number): boolean {
    const alerts = this.getAllAlerts();
    const alertId = this.generateAlertId(showId, season, episode);
    return alertId in alerts;
  }

  /**
   * Update an existing alert's notification timing
   */
  static updateAlert(alertId: string, notifyBeforeDays: NotifyBeforeDays): boolean {
    return this.edit(alertId, (alert) => alert && { ...alert, notifyBeforeDays });
  }

  /**
   * Check which alerts should be triggered now
   */
  static checkAlertsToTrigger(): AlertCheckResult {
    const alerts = this.listAlerts();
    const episodes = this.getAllAlerts();
    const now = new Date();
    const alertsToShow: NotificationData[] = [];
    const alertsToRemove: string[] = [];

    debugAlertLog('Current time:', now.toISOString());
    debugAlertLog('All alerts:', alerts);

    alerts.forEach(alert => {
      // Film ou série sans date : l'alerte attend.
      if (!alert.airDate) return;
      const daysDiff = daysUntil(alert.airDate, now);

      debugAlertLog(`Alert ${alert.id}:`, {
        airDate: alert.airDate,
        daysDiff,
        notifyBeforeDays: alert.notifyBeforeDays,
        dismissed: alert.dismissed,
        lastNotified: alert.lastNotified,
        shouldTrigger: daysDiff <= alert.notifyBeforeDays && !alert.dismissed,
        willSkipBecauseDismissed: alert.dismissed === true
      });

      // If the episode has already aired, remove the alert
      if (daysDiff < 0) {
        // Celle d'une série attend l'épisode suivant.
        if (isShowAlert(alert)) return;
        alertsToRemove.push(alert.id);
        return;
      }

      if (isShowAlert(alert) && hasOwnAlert(alert, episodes)) return;

      // Skip if user dismissed this alert permanently
      if (alert.dismissed === true) {
        debugAlertLog(`Skipping dismissed alert: ${alert.id}`);
        return;
      }

      // Check if we should trigger the alert
      // Trigger if we're at or past the notification threshold
      const shouldTrigger = daysDiff <= alert.notifyBeforeDays;

      // Check if we already notified recently (within last 12 hours to avoid spam)
      const lastNotified = alert.lastNotified ? new Date(alert.lastNotified) : null;
      const twelveHoursAgo = new Date(now.getTime() - 12 * 60 * 60 * 1000);
      const recentlyNotified = lastNotified && lastNotified > twelveHoursAgo;

      if (shouldTrigger && !recentlyNotified) {
        const message = this.generateNotificationMessage(alert, daysDiff);
        alertsToShow.push({
          id: alert.id,
          path: isMovieAlert(alert) ? `/movie/${encodeId(alert.movieId)}` : `/tv/${encodeId(alert.showId)}`,
          isMovie: isMovieAlert(alert),
          title: isMovieAlert(alert) ? alert.title : alert.showName,
          airDate: alert.airDate,
          daysUntilAir: daysDiff,
          message
        });
      }
    });

    // La première sortie est la seule nommée ; le même jour, l'ordre des numéros, comme sur les télés.
    const rank = (alert: NotificationData) => alert.airDate.slice(0, 10) + alert.id;
    alertsToShow.sort((a, b) => (rank(a) < rank(b) ? -1 : 1));

    debugAlertLog('Final result:', { alertsToShow, alertsToRemove });
    return { alertsToShow, alertsToRemove };
  }

  /**
   * Generate notification message based on days until air
   */
  static generateNotificationMessage(alert: ReleaseAlert, daysUntilAir: number): string {
    if (isMovieAlert(alert)) {
      const when = daysUntilAir === 0 ? 'Today' : daysUntilAir === 1 ? 'Tomorrow' : 'InDays';
      return i18n.t(`alerts.notification.${alert.release}${when}`, { title: alert.title, count: daysUntilAir });
    }
    const episodeText = !isShowAlert(alert) && alert.episodeName 
      ? i18n.t('alerts.notification.episodeWithName', { season: alert.season, episode: alert.episode, episodeName: alert.episodeName })
      : i18n.t('alerts.notification.episodeWithoutName', { season: alert.season, episode: alert.episode });

    if (daysUntilAir === 0) {
      return i18n.t('alerts.notification.airsToday', { episodeText, showName: alert.showName });
    } else if (daysUntilAir === 1) {
      return i18n.t('alerts.notification.airsTomorrow', { episodeText, showName: alert.showName });
    } else {
      return i18n.t('alerts.notification.airsInDays', { episodeText, showName: alert.showName, count: daysUntilAir });
    }
  }

  /**
   * Get the last check timestamp
   */
  static getLastCheckTime(): number {
    try {
      const stored = localStorage.getItem(LAST_CHECK_KEY);
      return stored ? parseInt(stored, 10) : 0;
    } catch (error) {
      console.error('Error reading last check time:', error);
      return 0;
    }
  }

  /**
   * Update the last check timestamp
   */
  static updateLastCheckTime(): void {
    try {
      localStorage.setItem(LAST_CHECK_KEY, Date.now().toString());
    } catch (error) {
      console.error('Error updating last check time:', error);
    }
  }

  /**
   * Check if it's time to run the alert check (every 5 minutes after initial check)
   */
  static shouldRunCheck(): boolean {
    const lastCheck = this.getLastCheckTime();
    const now = Date.now();

    // If no previous check (first time), always run
    if (lastCheck === 0) {
      debugAlertLog('First time check - running immediately');
      return true;
    }

    // Otherwise check every 5 minutes
    const checkInterval = 5 * 60 * 1000; // 5 minutes

    const shouldRun = (now - lastCheck) >= checkInterval;
    debugAlertLog('Should run check:', {
      lastCheck: new Date(lastCheck).toISOString(),
      now: new Date(now).toISOString(),
      timeSinceLastCheck: now - lastCheck,
      checkInterval: '5 minutes',
      shouldRun
    });

    return shouldRun;
  }

  /**
   * Clean up expired alerts (episodes that have already aired)
   */
  static cleanupExpiredAlerts(): number {
    const alerts = this.getAllAlerts();
    const now = new Date();
    let removedCount = 0;

    Object.values(alerts).forEach(alert => {
      if (daysUntil(alert.airDate, now) < 0) {
        delete alerts[alert.id];
        removedCount++;
      }
    });

    if (removedCount > 0) {
      this.saveAlerts(alerts);
    }

    return removedCount;
  }

  /**
   * Get alerts count
   */
  static getAlertsCount(): number {
    const alerts = this.getAllAlerts();
    return Object.keys(alerts).length;
  }

  /**
   * Get alerts for a specific show
   */
  static getAlertsForShow(showId: string): EpisodeAlert[] {
    const alerts = this.getAllAlerts();
    return Object.values(alerts).filter(alert => alert.showId === showId);
  }

  /**
   * Mark an alert as notified (update lastNotified timestamp)
   */
  static markAsNotified(alertId: string): boolean {
    return this.edit(alertId, (alert) => alert && { ...alert, lastNotified: new Date().toISOString() });
  }

  /**
   * Dismiss an alert permanently
   */
  static dismissAlert(alertId: string): boolean {
    return this.edit(alertId, (alert) => alert && { ...alert, dismissed: true });
  }
}
