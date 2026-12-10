/**
 * Planches d'aperçus publiées par l'hébergeur lui-même.
 *
 * Vodix range à côté du manifeste un fichier WebVTT (`seek.vtt`) dont chaque
 * repère pointe une case d'une planche JPEG : `seek-000.jpg#xywh=x,y,l,h`.
 * Une planche couvre une centaine d'instants : quelques requêtes suffisent
 * pour toute la barre, sans décoder de vidéo. Quand une source en déclare
 * une, le lecteur la préfère aux miniatures WebCodecs.
 */

export type SpriteCue = {
  start: number;
  end: number;
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

const TIMESTAMP = String.raw`(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`;
const TIMING = new RegExp(`^\\s*(${TIMESTAMP})\\s+-->\\s+(${TIMESTAMP})`);
const TARGET = /^(.+)#xywh=(\d+),(\d+),(\d+),(\d+)$/;

const seconds = (value: string): number =>
  value.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);

/**
 * Repères d'une planche, triés. Une image d'une autre origine que le fichier
 * est ignorée : le lecteur ne va chercher que chez l'hébergeur de la vidéo.
 */
export function parseSpriteVtt(text: string, base: string): SpriteCue[] {
  let origin: string;
  try {
    origin = new URL(base).origin;
  } catch {
    return [];
  }
  const cues: SpriteCue[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const times = TIMING.exec(lines[i] ?? '');
    const target = times && TARGET.exec(lines[i + 1]?.trim() ?? '');
    if (!times || !target) continue;
    let url: URL;
    try {
      url = new URL(target[1], base);
    } catch {
      continue;
    }
    const w = Number(target[4]);
    const h = Number(target[5]);
    if (url.origin !== origin || !w || !h) continue;
    cues.push({
      start: seconds(times[1]),
      end: seconds(times[2]),
      url: url.href,
      x: Number(target[2]),
      y: Number(target[3]),
      w,
      h,
    });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/**
 * Index du repère qui montre `time` : le dernier commencé. Avant le premier,
 * le premier ; après la fin, le dernier (le bout de la barre).
 */
export function spriteCueIndex(cues: readonly SpriteCue[], time: number): number {
  if (!cues.length) return -1;
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (cues[middle].start <= time) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

// ---------------------------------------------------------------------------
// Sources qui ont une planche
// ---------------------------------------------------------------------------

const MAX_REGISTERED = 50;
// Clé : adresse jouée par le lecteur (son `src`).
const registry = new Map<string, string>();

/** Déclare la planche d'une source ; la plus ancienne sort au-delà de 50. */
export function registerSeekSprites(mediaUrl: string, vttUrl: string): void {
  registry.delete(mediaUrl);
  registry.set(mediaUrl, vttUrl);
  while (registry.size > MAX_REGISTERED) registry.delete(registry.keys().next().value as string);
}

export function getSeekSpritesUrl(mediaUrl: string | undefined): string | null {
  return mediaUrl ? registry.get(mediaUrl) ?? null : null;
}

// ---------------------------------------------------------------------------
// Chargement, côté page
// ---------------------------------------------------------------------------

/** Case d'une planche à dessiner telle quelle : aucun découpage à attendre. */
export type SpriteFrame = {
  image: HTMLImageElement;
  x: number;
  y: number;
  w: number;
  h: number;
};

/** Une planche couvre ~16 min : au-delà, on ne les lit qu'à la demande. */
const MAX_PRELOADED_SHEETS = 12;

const loadImage = (url: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
  const image = new Image();
  image.decoding = 'async';
  image.onload = () => {
    // Décodée tout de suite : le premier dessin d'une case ne gèle pas la barre.
    // `decode()` manque aux vieux moteurs (Samsung Internet 2.2 des télés
    // Tizen, GlitchTip FRONTEND-M5) : l'image chargée suffit alors.
    if (typeof image.decode !== 'function') {
      resolve(image);
      return;
    }
    image.decode().catch(() => undefined).then(() => resolve(image));
  };
  image.onerror = () => reject(new Error(`Planche illisible : ${url}`));
  image.src = url;
});

export class SpriteThumbnails {
  readonly url: string;
  private cues: SpriteCue[] | null = null;
  private cuesPromise: Promise<SpriteCue[] | null> | null = null;
  // Planches gardées en <img> : le navigateur libère leurs pixels au besoin.
  private sheets = new Map<string, Promise<HTMLImageElement | null>>();
  // Planches arrivées, lisibles sans attendre.
  private ready = new Map<string, HTMLImageElement>();
  private failed = false;
  private disposed = false;

  constructor(url: string) {
    this.url = url;
  }

  /** Pas de planche lisible : à l'appelant de passer à autre chose. */
  get disabled(): boolean {
    return this.failed;
  }

  /** Lit le fichier des repères en avance, pour un premier survol sans attente. */
  prefetch(): void {
    void this.loadCues();
  }

  /**
   * Case de cet instant, si sa planche est déjà là. Synchrone : la miniature
   * suit le curseur image par image, même quand il ne s'arrête jamais.
   */
  peek(time: number): SpriteFrame | null {
    if (!this.cues || this.disposed) return null;
    const cue = this.cues[spriteCueIndex(this.cues, time)];
    const image = cue && this.ready.get(cue.url);
    return image ? { image, x: cue.x, y: cue.y, w: cue.w, h: cue.h } : null;
  }

  /** Case de cet instant, après lecture de l'index et de sa planche. */
  async load(time: number): Promise<SpriteFrame | null> {
    const cues = await this.loadCues();
    if (!cues || this.disposed) return null;
    const cue = cues[spriteCueIndex(cues, time)];
    if (!cue) return null;
    const sheet = this.loadSheet(cue.url);
    // Les autres planches suivent : la suite de la barre s'affichera sans attente.
    this.preloadSheets(cues);
    if (!(await sheet) || this.disposed) return null;
    return this.peek(time);
  }

  dispose(): void {
    this.disposed = true;
    this.sheets.clear();
    this.ready.clear();
  }

  private loadCues(): Promise<SpriteCue[] | null> {
    if (!this.cuesPromise) {
      this.cuesPromise = fetch(this.url, { credentials: 'omit' })
        .then((response) => (response.ok ? response.text() : ''))
        .then((text) => parseSpriteVtt(text, this.url))
        .catch(() => [])
        .then((cues) => {
          if (!cues.length) {
            // Publication sans aperçus, ou jeton expiré : on n'insiste pas.
            this.failed = true;
            return null;
          }
          this.cues = cues;
          return cues;
        });
    }
    return this.cuesPromise;
  }

  private preloadSheets(cues: readonly SpriteCue[]): void {
    const urls = new Set(cues.map((cue) => cue.url));
    if (urls.size > MAX_PRELOADED_SHEETS) return;
    for (const url of urls) void this.loadSheet(url);
  }

  private loadSheet(url: string): Promise<HTMLImageElement | null> {
    let sheet = this.sheets.get(url);
    if (!sheet) {
      sheet = loadImage(url).then((image) => {
        if (!this.disposed) this.ready.set(url, image);
        return image;
      }, () => {
        // Une planche ratée n'en condamne pas d'autres : réessayer plus tard.
        this.sheets.delete(url);
        return null;
      });
      this.sheets.set(url, sheet);
    }
    return sheet;
  }
}
