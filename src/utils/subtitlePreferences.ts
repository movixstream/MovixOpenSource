export const SUBTITLE_STYLE_STORAGE_KEY = 'subtitleStyle';
export const SUBTITLE_STYLE_CHANGED_EVENT = 'movix:subtitle-style-changed';
export const SUBTITLE_STYLE_PREVIEW_EVENT = 'movix:subtitle-style-preview';
export const SUBTITLE_GUIDE_RATIOS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4] as const;

export type SubtitleFontSizeMode = 'auto' | 'manual';
export type SubtitleEdgeStyle = 'shadow' | 'outline' | 'none';
export type SubtitleFontFamily =
  | 'standard'
  | 'atkinson'
  | 'lexend'
  | 'opendyslexic'
  | 'arial'
  | 'verdana'
  | 'trebuchet'
  | 'tahoma'
  | 'serif'
  | 'monospace'
  // Police importée par l'utilisateur (voir subtitleCustomFont.ts).
  | 'custom';
export type SubtitleFontWeight = number;

export const SUBTITLE_FONT_FAMILIES: Readonly<Record<SubtitleFontFamily, string>> = Object.freeze({
  standard: 'Inter, ui-sans-serif, system-ui, sans-serif',
  atkinson: '"Atkinson Hyperlegible", Inter, ui-sans-serif, system-ui, sans-serif',
  lexend: 'Lexend, Inter, ui-sans-serif, system-ui, sans-serif',
  opendyslexic: 'OpenDyslexic, Inter, ui-sans-serif, system-ui, sans-serif',
  arial: 'Arial, Helvetica, sans-serif',
  verdana: 'Verdana, Geneva, sans-serif',
  trebuchet: '"Trebuchet MS", Tahoma, sans-serif',
  tahoma: 'Tahoma, Verdana, sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  monospace: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  // Tant que la police importée n'est pas chargée (ou absente sur cet appareil), Inter prend le relais.
  custom: '"MovixSubtitleCustom", Inter, ui-sans-serif, system-ui, sans-serif',
});

const SUBTITLE_FONT_FAMILY_VALUES = Object.keys(SUBTITLE_FONT_FAMILIES) as SubtitleFontFamily[];

export interface SubtitlePreferences {
  version: 3;
  fontSizeMode: SubtitleFontSizeMode;
  fontSizePx: number;
  bottomOffsetPx: number;
  positionXPercent: number;
  color: string;
  edgeStyle: SubtitleEdgeStyle;
  edgeColor: string;
  edgeSizePx: number;
  backgroundEnabled: boolean;
  backgroundOpacity: number;
  fontFamily: SubtitleFontFamily;
  fontWeight: SubtitleFontWeight;
  delay: number;
}

export type SubtitlePreferencePatch = Partial<Omit<SubtitlePreferences, 'version'>>;

export const DEFAULT_SUBTITLE_PREFERENCES: Readonly<SubtitlePreferences> = Object.freeze({
  version: 3,
  fontSizeMode: 'auto',
  fontSizePx: 24,
  bottomOffsetPx: 96,
  positionXPercent: 50,
  color: '#ffffff',
  edgeStyle: 'none',
  backgroundEnabled: true,
  backgroundOpacity: 0.4,
  fontFamily: 'standard',
  edgeColor: '#000000',
  edgeSizePx: 2,
  fontWeight: 700,
  delay: 0,
});

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const SUBTITLE_FONT_SIZE_RANGE = Object.freeze({ min: 8, max: 48 });
export const SUBTITLE_BOTTOM_OFFSET_RANGE = Object.freeze({ min: 25, max: 900 });
export const SUBTITLE_DELAY_LIMIT = 30;

// Choix en un clic proposés dans l'interface. Les valeurs intermédiaires
// (curseur, glisser dans l'aperçu, anciennes préférences) restent valides.
export const SUBTITLE_SIZE_STEPS = Object.freeze([
  { id: 'small', fontSizePx: 18 },
  { id: 'medium', fontSizePx: 24 },
  { id: 'large', fontSizePx: 30 },
  { id: 'xlarge', fontSizePx: 36 },
] as const);

export const SUBTITLE_HEIGHT_STEPS = Object.freeze([
  { id: 'low', bottomOffsetPx: 96 },
  { id: 'raised', bottomOffsetPx: 220 },
  { id: 'high', bottomOffsetPx: 900 },
] as const);

export const SUBTITLE_BACKGROUND_STEPS = Object.freeze([
  { id: 'light', backgroundOpacity: 0.25 },
  { id: 'normal', backgroundOpacity: 0.4 },
  { id: 'strong', backgroundOpacity: 0.7 },
  { id: 'solid', backgroundOpacity: 1 },
] as const);

export const SUBTITLE_EDGE_SIZE_STEPS = Object.freeze([
  { id: 'thin', edgeSizePx: 1 },
  { id: 'medium', edgeSizePx: 2 },
  { id: 'thick', edgeSizePx: 4 },
] as const);

export const SUBTITLE_WEIGHT_STEPS = Object.freeze([
  { id: 'normal', fontWeight: 400 },
  { id: 'bold', fontWeight: 700 },
  { id: 'heavy', fontWeight: 900 },
] as const);

/** Indice du cran le plus proche, pour toujours montrer un choix actif. */
export function getNearestStepIndex(value: number, steps: readonly number[]): number {
  if (!Number.isFinite(value)) return 0;
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  steps.forEach((step, index) => {
    const distance = Math.abs(step - value);
    if (distance < nearestDistance) {
      nearestIndex = index;
      nearestDistance = distance;
    }
  });
  return nearestIndex;
}

/** Taille rapportée à la taille normale (1 = 100 %), plus parlante que des pixels. */
export function getSubtitleSizeRatio(fontSizePx: number): number {
  const safe = Number.isFinite(fontSizePx) ? fontSizePx : DEFAULT_SUBTITLE_PREFERENCES.fontSizePx;
  return Math.round((safe / DEFAULT_SUBTITLE_PREFERENCES.fontSizePx) * 100) / 100;
}

export type SubtitleStylePresetId = 'classic' | 'outline' | 'shadow' | 'yellow';

export interface SubtitleStylePreset {
  id: SubtitleStylePresetId;
  // Un style ne règle que la couleur, le fond et le contour : la taille,
  // la position, la police et l'épaisseur du texte restent celles de l'utilisateur.
  patch: Readonly<SubtitlePreferencePatch>;
}

export const SUBTITLE_STYLE_PRESETS: ReadonlyArray<SubtitleStylePreset> = Object.freeze([
  {
    id: 'classic',
    patch: Object.freeze({ color: '#ffffff', edgeStyle: 'none', backgroundEnabled: true, backgroundOpacity: 0.4 }),
  },
  {
    id: 'outline',
    patch: Object.freeze({ color: '#ffffff', edgeStyle: 'outline', edgeColor: '#000000', edgeSizePx: 2, backgroundEnabled: false }),
  },
  {
    id: 'shadow',
    patch: Object.freeze({ color: '#ffffff', edgeStyle: 'shadow', edgeColor: '#000000', edgeSizePx: 2, backgroundEnabled: false }),
  },
  {
    id: 'yellow',
    patch: Object.freeze({ color: '#fcd34d', edgeStyle: 'outline', edgeColor: '#000000', edgeSizePx: 2, backgroundEnabled: false }),
  },
] as const);

export function getActiveSubtitlePresetId(preferences: SubtitlePreferences): SubtitleStylePresetId | null {
  const match = SUBTITLE_STYLE_PRESETS.find(({ patch }) => (
    (Object.keys(patch) as Array<keyof SubtitlePreferencePatch>).every((key) => preferences[key] === patch[key])
  ));
  return match?.id ?? null;
}

/** Vrai tant que rien n'a été personnalisé (le décalage n'est pas un réglage d'apparence). */
export function isDefaultSubtitleAppearance(preferences: SubtitlePreferences): boolean {
  return (Object.keys(DEFAULT_SUBTITLE_PREFERENCES) as Array<keyof SubtitlePreferences>).every((key) => (
    key === 'delay' || key === 'fontSizeMode' || preferences[key] === DEFAULT_SUBTITLE_PREFERENCES[key]
  ));
}

export function getSubtitleSafeWidthCss(maxWidthPercent: number): string {
  const normalized = clamp(Number.isFinite(maxWidthPercent) ? maxWidthPercent : 100, 20, 100);
  const width = Number(normalized.toFixed(2));
  const safeInset = Number((24 * normalized / 100).toFixed(2));
  return `calc(${width}% - ${safeInset}px)`;
}
const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);
const isHexColor = (value: unknown): value is string => (
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
);

export interface SubtitleGuideSnap {
  index: number;
  ratio: number;
  positionPx: number;
}

export function getSubtitleGuideSnap(
  coordinatePx: number,
  extentPx: number,
  thresholdPx: number,
): SubtitleGuideSnap | null {
  if (![coordinatePx, extentPx, thresholdPx].every(Number.isFinite) || extentPx <= 0 || thresholdPx < 0) return null;
  let nearest: SubtitleGuideSnap | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;

  SUBTITLE_GUIDE_RATIOS.forEach((ratio, index) => {
    const positionPx = extentPx * ratio;
    const distance = Math.abs(coordinatePx - positionPx);
    if (distance < nearestDistance) {
      nearest = { index, ratio, positionPx };
      nearestDistance = distance;
    }
  });

  return nearestDistance <= thresholdPx ? nearest : null;
}

export function scaleSubtitleFontSizeFromPointer(
  startFontSizePx: number,
  startDistancePx: number,
  currentDistancePx: number,
): number {
  const safeStartSize = Number.isFinite(startFontSizePx) ? startFontSizePx : DEFAULT_SUBTITLE_PREFERENCES.fontSizePx;
  if (!Number.isFinite(startDistancePx) || !Number.isFinite(currentDistancePx) || startDistancePx <= 0) {
    return Math.round(clamp(safeStartSize, 8, 48));
  }
  return Math.round(clamp(safeStartSize * (currentDistancePx / startDistancePx), 8, 48));
}

export function getDirectionalResizeDistance(
  pointerX: number,
  pointerY: number,
  anchorX: number,
  anchorY: number,
  directionX: number,
  directionY: number,
  startWidth: number,
  startHeight: number,
): number {
  if (![pointerX, pointerY, anchorX, anchorY, directionX, directionY, startWidth, startHeight].every(Number.isFinite)) {
    return 0;
  }

  const signedX = Math.sign(directionX);
  const signedY = Math.sign(directionY);
  if (signedY === 0) return Math.max(0, (pointerX - anchorX) * signedX);
  if (signedX === 0) return Math.max(0, (pointerY - anchorY) * signedY);

  const diagonal = Math.hypot(startWidth, startHeight);
  if (diagonal <= 0) return 0;
  const projectedDistance = (pointerX - anchorX) * signedX * startWidth / diagonal
    + (pointerY - anchorY) * signedY * startHeight / diagonal;
  return Math.max(0, projectedDistance);
}

const migrateLegacyFontSize = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value <= 4 ? value * 16 : value;
  if (value === 'small') return 16;
  if (value === 'large') return 32;
  if (value === 'medium') return 24;
  return DEFAULT_SUBTITLE_PREFERENCES.fontSizePx;
};

const migrateLegacyColor = (value: unknown): string => {
  if (value === 'yellow') return '#fcd34d';
  if (value === 'white') return '#ffffff';
  return isHexColor(value) ? value.toLowerCase() : DEFAULT_SUBTITLE_PREFERENCES.color;
};

export function getRelativeLuminance(hex: string): number {
  const safe = isHexColor(hex) ? hex : '#ffffff';
  const channels = [1, 3, 5].map((offset) => parseInt(safe.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) => channel <= 0.03928
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

export interface SubtitleEdgeStyles {
  textShadow: string;
  WebkitTextStroke: string;
  paintOrder?: 'stroke fill';
}

export function getSubtitleEdgeStyles(
  edgeStyle: SubtitleEdgeStyle,
  edgeColor: string,
  edgeSizePx = DEFAULT_SUBTITLE_PREFERENCES.edgeSizePx,
  scale = 1,
): SubtitleEdgeStyles {
  const safeColor = isHexColor(edgeColor) ? edgeColor.toLowerCase() : DEFAULT_SUBTITLE_PREFERENCES.edgeColor;
  const safeScale = clamp(Number.isFinite(scale) ? scale : 1, 0.1, 1);
  const visualSize = Number(clamp(edgeSizePx * safeScale, 0.5, 6).toFixed(2));

  if (edgeStyle === 'shadow') {
    return {
      textShadow: `0 ${visualSize}px ${Number((visualSize * 3).toFixed(2))}px ${safeColor}, 0 0 ${Number((visualSize * 1.5).toFixed(2))}px ${safeColor}`,
      WebkitTextStroke: '0 transparent',
    };
  }

  if (edgeStyle === 'outline') {
    return {
      textShadow: 'none',
      WebkitTextStroke: `${visualSize}px ${safeColor}`,
      paintOrder: 'stroke fill',
    };
  }

  return {
    textShadow: 'none',
    WebkitTextStroke: '0 transparent',
  };
}

export function normalizeSubtitlePreferences(value: unknown): SubtitlePreferences {
  const raw = isRecord(value) ? value : {};
  const hasStoredFontSize = raw.fontSizePx !== undefined || raw.fontSize !== undefined;
  const migrateV2AutoFontSize = raw.version === 2 && raw.fontSizeMode === 'auto' && raw.fontSizePx === 32;
  const migrateV2DefaultHeight = raw.version === 2 && raw.bottomOffsetPx === 275;
  const fontSizePx = migrateV2AutoFontSize
    ? DEFAULT_SUBTITLE_PREFERENCES.fontSizePx
    : typeof raw.fontSizePx === 'number'
      ? raw.fontSizePx
    : migrateLegacyFontSize(raw.fontSize);
  const legacyBackground = raw.backgroundColor === 'transparent'
    ? 0.1
    : raw.backgroundColor === 'dark'
      ? 0.7
      : raw.backgroundColor === 'semi'
        ? 0.4
        : undefined;
  const backgroundOpacity = typeof raw.backgroundOpacity === 'number'
    ? raw.backgroundOpacity
    : legacyBackground ?? DEFAULT_SUBTITLE_PREFERENCES.backgroundOpacity;
  const normalizedBackgroundOpacity = clamp(Number.isFinite(backgroundOpacity) ? backgroundOpacity : 0.4, 0, 1);
  const fontWeight = raw.fontWeight === 'bold'
    ? 700
    : raw.fontWeight === 'normal'
      ? 400
      : typeof raw.fontWeight === 'number' && Number.isFinite(raw.fontWeight)
        ? raw.fontWeight
        : DEFAULT_SUBTITLE_PREFERENCES.fontWeight;
  return {
    version: 3,
    fontSizeMode: raw.fontSizeMode === 'manual' || (raw.fontSizeMode === undefined && hasStoredFontSize) ? 'manual' : 'auto',
    fontSizePx: clamp(Number.isFinite(fontSizePx) ? fontSizePx : DEFAULT_SUBTITLE_PREFERENCES.fontSizePx, 8, 48),
    bottomOffsetPx: clamp(migrateV2DefaultHeight
      ? DEFAULT_SUBTITLE_PREFERENCES.bottomOffsetPx
      : typeof raw.bottomOffsetPx === 'number' && Number.isFinite(raw.bottomOffsetPx)
        ? raw.bottomOffsetPx
        : DEFAULT_SUBTITLE_PREFERENCES.bottomOffsetPx, 25, 900),
    positionXPercent: clamp(typeof raw.positionXPercent === 'number' && Number.isFinite(raw.positionXPercent) ? raw.positionXPercent : 50, 0, 100),
    color: migrateLegacyColor(raw.color),
    edgeStyle: raw.edgeStyle === 'shadow' || raw.edgeStyle === 'outline' ? raw.edgeStyle : DEFAULT_SUBTITLE_PREFERENCES.edgeStyle,
    edgeColor: isHexColor(raw.edgeColor) ? raw.edgeColor.toLowerCase() : DEFAULT_SUBTITLE_PREFERENCES.edgeColor,
    edgeSizePx: clamp(typeof raw.edgeSizePx === 'number' && Number.isFinite(raw.edgeSizePx)
      ? raw.edgeSizePx
      : DEFAULT_SUBTITLE_PREFERENCES.edgeSizePx, 0.5, 6),
    backgroundEnabled: typeof raw.backgroundEnabled === 'boolean'
      ? raw.backgroundEnabled
      : normalizedBackgroundOpacity > 0,
    backgroundOpacity: normalizedBackgroundOpacity,
    fontFamily: typeof raw.fontFamily === 'string' && SUBTITLE_FONT_FAMILY_VALUES.includes(raw.fontFamily as SubtitleFontFamily)
      ? raw.fontFamily as SubtitleFontFamily
      : 'standard',
    fontWeight: clamp(Math.round(fontWeight), 100, 900),
    delay: clamp(typeof raw.delay === 'number' && Number.isFinite(raw.delay) ? raw.delay : 0, -SUBTITLE_DELAY_LIMIT, SUBTITLE_DELAY_LIMIT),
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const getBrowserStorage = (): StorageLike | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export function loadSubtitlePreferences(storage: StorageLike | null = getBrowserStorage()): SubtitlePreferences {
  if (!storage) return { ...DEFAULT_SUBTITLE_PREFERENCES };
  try {
    const saved = storage.getItem(SUBTITLE_STYLE_STORAGE_KEY);
    return normalizeSubtitlePreferences(saved ? JSON.parse(saved) : null);
  } catch {
    return { ...DEFAULT_SUBTITLE_PREFERENCES };
  }
}

export function saveSubtitlePreferences(
  value: unknown,
  storage: StorageLike | null = getBrowserStorage(),
  eventTarget: EventTarget | null = typeof window === 'undefined' ? null : window,
): SubtitlePreferences {
  const normalized = normalizeSubtitlePreferences(value);
  try {
    storage?.setItem(SUBTITLE_STYLE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Preferences stay usable in memory when storage is unavailable.
  }
  if (eventTarget && typeof CustomEvent !== 'undefined') {
    eventTarget.dispatchEvent(new CustomEvent(SUBTITLE_STYLE_CHANGED_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function resetSubtitleAppearance(current: SubtitlePreferences): SubtitlePreferences {
  return { ...DEFAULT_SUBTITLE_PREFERENCES, delay: current.delay };
}

export const SUBTITLE_DELAY_SCOPE_STORAGE_KEY = 'subtitleDelayScope';

/**
 * Le décalage corrige la synchro d'une vidéo précise. On retient pour laquelle
 * (et avec quelle valeur) il a été réglé : il survit ainsi à un rechargement de
 * la même vidéo, mais pas au passage à la suivante ni à une valeur venue d'ailleurs.
 */
export function isSubtitleDelayScopedTo(
  contentKey: string | null,
  delay: number,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!contentKey || !storage) return false;
  try {
    const saved = storage.getItem(SUBTITLE_DELAY_SCOPE_STORAGE_KEY);
    const scope: unknown = saved ? JSON.parse(saved) : null;
    return isRecord(scope) && scope.contentKey === contentKey && scope.delay === delay;
  } catch {
    return false;
  }
}

export function rememberSubtitleDelayScope(
  contentKey: string | null,
  delay: number,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  if (!contentKey || !storage) return;
  try {
    storage.setItem(SUBTITLE_DELAY_SCOPE_STORAGE_KEY, JSON.stringify({ contentKey, delay }));
  } catch {
    // Sans stockage, le décalage repart simplement de zéro à la prochaine vidéo.
  }
}

export interface SubtitleViewport {
  width: number;
  height: number;
  blockWidth: number;
  blockHeight: number;
  controlsInset?: number;
  minScale?: number;
}

export interface SubtitlePlacement {
  scale: number;
  fontSizePx: number;
  leftPx: number;
  bottomPx: number;
}

export function getSubtitleResponsiveScale(width: number, height: number, minScale = 0.35): number {
  const safeMinScale = clamp(Number.isFinite(minScale) ? minScale : 0.35, 0.1, 1);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return safeMinScale;
  return clamp(Math.min(width / 1920, height / 1080), safeMinScale, 1);
}

function getSubtitleVerticalScale(height: number, minScale = 0.35): number {
  const safeMinScale = clamp(Number.isFinite(minScale) ? minScale : 0.35, 0.1, 1);
  if (!Number.isFinite(height) || height <= 0) return safeMinScale;
  return clamp(height / 1080, safeMinScale, 1);
}

export function calculateSubtitlePlacement(
  preferences: SubtitlePreferences,
  viewport: SubtitleViewport,
): SubtitlePlacement {
  const scale = getSubtitleResponsiveScale(viewport.width, viewport.height, viewport.minScale);
  const verticalScale = getSubtitleVerticalScale(viewport.height, viewport.minScale);
  const edgePadding = 12;
  const halfWidth = viewport.blockWidth / 2;
  const desiredLeft = viewport.width * (preferences.positionXPercent / 100);
  const minLeft = Math.min(viewport.width / 2, halfWidth + edgePadding);
  const maxLeft = Math.max(viewport.width / 2, viewport.width - halfWidth - edgePadding);
  const minBottom = Math.max(edgePadding, viewport.controlsInset ?? 0);
  const maxBottom = Math.max(minBottom, viewport.height - viewport.blockHeight - edgePadding);

  return {
    scale,
    fontSizePx: preferences.fontSizePx * scale,
    leftPx: clamp(desiredLeft, minLeft, maxLeft),
    bottomPx: clamp(preferences.bottomOffsetPx * verticalScale, minBottom, maxBottom),
  };
}

export function preferencesFromDrag(
  _preferences: SubtitlePreferences,
  viewport: SubtitleViewport,
  centerX: number,
  centerY: number,
): Pick<SubtitlePreferences, 'positionXPercent' | 'bottomOffsetPx'> {
  const verticalScale = getSubtitleVerticalScale(viewport.height, viewport.minScale);
  const minCenterX = viewport.blockWidth / 2 + 12;
  const maxCenterX = viewport.width - viewport.blockWidth / 2 - 12;
  const safeCenterX = clamp(centerX, Math.min(minCenterX, viewport.width / 2), Math.max(maxCenterX, viewport.width / 2));
  const minBottom = Math.max(12, viewport.controlsInset ?? 0);
  const maxBottom = Math.max(minBottom, viewport.height - viewport.blockHeight - 12);
  const actualBottom = clamp(viewport.height - centerY - viewport.blockHeight / 2, minBottom, maxBottom);

  return {
    positionXPercent: clamp((safeCenterX / viewport.width) * 100, 0, 100),
    bottomOffsetPx: clamp(actualBottom / verticalScale, 25, 900),
  };
}
