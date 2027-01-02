// Cumul du temps passé sur un contenu (ou une page) pour le Wrapped, sans
// React ni DOM : l'horloge, le réglage de confidentialité et l'envoi sont
// fournis par l'appelant, ce qui permet de tester chaque cas à la main.
// Partagé par le site (hooks/useWrappedTracker.ts) et l'appli LG
// (app-webos/src/app/lib/watched.ts).
//
// Règles :
// - le temps ne compte que si le suivi est actif, l'onglet visible, une cible
//   connue et la collecte autorisée ; collecte coupée = rien n'est cumulé ni
//   envoyé, quel que soit le chemin (onglet masqué, démontage, changement) ;
// - le temps cumulé appartient à la cible en cours : un changement de contenu
//   envoie d'abord le reste à l'ancien ;
// - un envoi raté (réseau, 429, 5xx) garde son temps pour l'envoi suivant, dans
//   la limite acceptée par le serveur pour un envoi.

/** En dessous, un envoi périodique ne vaut pas une requête. */
export const WRAPPED_MIN_SECONDS_TO_SEND = 5;
/** Un trou aussi long entre deux relevés = onglet endormi : rien n'est compté. */
export const WRAPPED_MAX_GAP_SECONDS = 60;
/** Durée maximale d'un envoi côté serveur (POST /api/wrapped/track). */
export const WRAPPED_MAX_SECONDS_PER_SEND = 60;
const SEND_INTERVAL_MS = 30_000;
const RETRY_DELAY_MS = 4_000;

export interface ViewingData {
    contentType: 'movie' | 'tv' | 'anime' | 'live-tv';
    contentId: string;
    contentTitle?: string;
    seasonNumber?: number;
    episodeNumber?: number;
}

export interface PageData {
    pageName: string;
    contentId?: string; // TMDB ID for detail pages (movie-details, tv-details)
    meta?: Record<string, unknown>;
}

export type TrackerTarget =
    | { mode: 'viewing'; data: ViewingData }
    | { mode: 'page'; data: PageData };

/** Corps de POST /api/wrapped/track. */
export function wrappedPayload(
    { userId, profileId }: { userId: string; profileId: string | null },
    target: TrackerTarget,
    seconds: number,
    now: Date,
): Record<string, unknown> {
    const payload: Record<string, unknown> = {
        userId,
        profileId,
        type: target.mode,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        duration: seconds,
    };
    if (target.mode === 'viewing') {
        payload.contentType = target.data.contentType;
        payload.contentId = target.data.contentId;
        payload.contentTitle = target.data.contentTitle;
        payload.seasonNumber = target.data.seasonNumber;
        payload.episodeNumber = target.data.episodeNumber;
        payload.hourOfDay = now.getHours();
    } else {
        payload.pageName = target.data.pageName;
        payload.contentId = target.data.contentId;
        payload.meta = target.data.meta;
    }
    return payload;
}

/** Livré ou refus définitif (4xx) : ne pas renvoyer. 429 et 5xx : à retenter. */
export function isWrappedSettled(status: number): boolean {
    return (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 429);
}

export interface WrappedTrackerDeps<Target> {
    now: () => number;
    collectionEnabled: () => boolean;
    /** Résout à `false` quand l'envoi doit être retenté plus tard. */
    send: (target: Target, seconds: number) => Promise<boolean>;
}

export interface WrappedTracker<Target> {
    setTarget: (target: Target | null) => void;
    setActive: (active: boolean) => void;
    setVisible: (visible: boolean) => void;
    /**
     * Envoi périodique (toutes les 30 s côté hook). Résout à `true` quand
     * l'envoi a raté : le serveur ne crédite que le temps réel récent, donc un
     * nouvel essai n'est utile que dans les secondes qui suivent.
     */
    tick: () => Promise<boolean>;
    pendingSeconds: () => number;
}

export function createWrappedTracker<Target>(deps: WrappedTrackerDeps<Target>): WrappedTracker<Target> {
    let target: Target | null = null;
    let active = false;
    let visible = true;
    let pending = 0;
    // Début de la tranche en cours ; null tant que rien ne doit être compté.
    let since: number | null = null;
    let sending = false;

    const counting = () => active && visible && target !== null;

    // Verse la tranche écoulée dans le cumul, puis repart de maintenant.
    function harvest() {
        const now = deps.now();
        if (!deps.collectionEnabled()) {
            pending = 0;
            since = null;
            return;
        }
        if (since !== null) {
            const elapsed = (now - since) / 1000;
            if (elapsed > 0 && elapsed < WRAPPED_MAX_GAP_SECONDS) {
                pending = Math.min(WRAPPED_MAX_SECONDS_PER_SEND, pending + elapsed);
            }
        }
        since = counting() ? now : null;
    }

    async function flush(minSeconds: number): Promise<boolean> {
        harvest();
        if (sending || target === null || pending < minSeconds) return false;
        const seconds = Math.floor(pending);
        if (seconds < 1) return false;
        const sentTarget = target;
        pending -= seconds;
        sending = true;
        let delivered = false;
        try {
            delivered = await deps.send(sentTarget, seconds);
        } catch {
            delivered = false;
        }
        sending = false;
        // La cible a pu changer pendant l'envoi : ce temps ne lui appartient pas.
        if (!delivered && target === sentTarget) {
            pending = Math.min(WRAPPED_MAX_SECONDS_PER_SEND, pending + seconds);
        }
        return !delivered;
    }

    return {
        setTarget(next) {
            harvest();
            const previous = target;
            const seconds = Math.floor(pending);
            target = next;
            pending = 0;
            since = counting() && deps.collectionEnabled() ? deps.now() : null;
            if (previous !== null && seconds >= 1) {
                void deps.send(previous, seconds).catch(() => false);
            }
        },
        setActive(next) {
            if (next === active) return;
            harvest();
            active = next;
            since = counting() && deps.collectionEnabled() ? deps.now() : null;
        },
        setVisible(next) {
            if (next === visible) return;
            harvest();
            visible = next;
            since = counting() && deps.collectionEnabled() ? deps.now() : null;
            // Onglet masqué : il peut ne jamais revenir, on envoie ce qu'on a.
            if (!next) void flush(WRAPPED_MIN_SECONDS_TO_SEND);
        },
        tick() {
            return flush(WRAPPED_MIN_SECONDS_TO_SEND);
        },
        pendingSeconds() {
            return pending;
        },
    };
}

/** Lance l'envoi périodique ; la fonction rendue l'arrête. */
export function startWrappedSending(tracker: Pick<WrappedTracker<unknown>, 'tick'>): () => void {
    // Envoi raté : un seul nouvel essai, vite. Le serveur ne crédite que le
    // temps réel des ~35 dernières secondes, attendre le cycle suivant
    // ferait perdre presque tout le temps de l'envoi raté.
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const sendInterval = setInterval(() => {
        void tracker.tick().then((failed) => {
            if (!failed) return;
            clearTimeout(retryTimer);
            retryTimer = setTimeout(() => { void tracker.tick(); }, RETRY_DELAY_MS);
        });
    }, SEND_INTERVAL_MS);
    return () => {
        clearInterval(sendInterval);
        clearTimeout(retryTimer);
    };
}
