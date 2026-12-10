import React, { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Loader2, RotateCcw, Upload, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BgColorPickerPanel } from '@/components/Settings/BgColorPickerPanel';
import { SettingsToggle } from '@/components/Settings/SettingsToggle';
import { SmoothRange } from '@/components/ui/SmoothRange';
import { useCustomSubtitleFont } from '@/hooks/useCustomSubtitleFont';
import { SUBTITLE_CUSTOM_FONT_ACCEPT } from '@/utils/subtitleCustomFont';
import {
  DEFAULT_SUBTITLE_PREFERENCES,
  getActiveSubtitlePresetId,
  getNearestStepIndex,
  getSubtitleEdgeStyles,
  getSubtitleSizeRatio,
  isDefaultSubtitleAppearance,
  SUBTITLE_BACKGROUND_STEPS,
  SUBTITLE_BOTTOM_OFFSET_RANGE,
  SUBTITLE_EDGE_SIZE_STEPS,
  SUBTITLE_FONT_FAMILIES,
  SUBTITLE_FONT_SIZE_RANGE,
  SUBTITLE_HEIGHT_STEPS,
  SUBTITLE_SIZE_STEPS,
  SUBTITLE_STYLE_PRESETS,
  SUBTITLE_WEIGHT_STEPS,
  type SubtitleEdgeStyle,
  type SubtitleFontFamily,
  type SubtitlePreferencePatch,
  type SubtitlePreferences,
} from '@/utils/subtitlePreferences';

export interface SubtitleStyleControlsProps {
  preferences: SubtitlePreferences;
  onChange: (patch: SubtitlePreferencePatch) => void;
  onPreviewChange?: (patch: SubtitlePreferencePatch) => void;
  onCommitPreview?: () => void;
  onReset: () => void;
  /**
   * `compact` (lecteur) : l'essentiel d'abord, le reste replié, la vraie vidéo sert d'aperçu.
   * `full` (paramètres) : tout est visible, rangé par groupes.
   */
  density?: 'full' | 'compact';
  /** Contenu libre affiché à la fin des réglages repliés du mode compact. */
  footer?: React.ReactNode;
}

const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
const TEXT_BUTTON = `rounded text-xs font-medium text-red-400 transition-colors duration-150 hover:text-red-300 motion-reduce:transition-none ${FOCUS_RING}`;

const EDGE_OPTIONS: ReadonlyArray<{ value: SubtitleEdgeStyle; labelKey: string }> = [
  { value: 'none', labelKey: 'settings.subtitles.edgeNone' },
  { value: 'shadow', labelKey: 'settings.subtitles.edgeShadow' },
  { value: 'outline', labelKey: 'settings.subtitles.edgeOutline' },
];
const FONT_OPTIONS: ReadonlyArray<{ value: SubtitleFontFamily; labelKey: string }> = [
  { value: 'standard', labelKey: 'settings.subtitles.fontStandard' },
  { value: 'atkinson', labelKey: 'settings.subtitles.fontAtkinson' },
  { value: 'lexend', labelKey: 'settings.subtitles.fontLexend' },
  { value: 'opendyslexic', labelKey: 'settings.subtitles.fontOpenDyslexic' },
  { value: 'arial', labelKey: 'settings.subtitles.fontArial' },
  { value: 'verdana', labelKey: 'settings.subtitles.fontVerdana' },
  { value: 'trebuchet', labelKey: 'settings.subtitles.fontTrebuchet' },
  { value: 'tahoma', labelKey: 'settings.subtitles.fontTahoma' },
  { value: 'serif', labelKey: 'settings.subtitles.fontSerif' },
  { value: 'monospace', labelKey: 'settings.subtitles.fontMonospace' },
];
const CUSTOM_FONT_ERROR_KEYS = {
  type: 'settings.subtitles.customFontErrorType',
  size: 'settings.subtitles.customFontErrorSize',
  invalid: 'settings.subtitles.customFontErrorInvalid',
  unsupported: 'settings.subtitles.customFontErrorUnsupported',
} as const;
const COLOR_OPTIONS = [
  { color: '#ffffff', labelKey: 'settings.subtitles.colorWhite' },
  { color: '#fcd34d', labelKey: 'settings.subtitles.colorYellow' },
  { color: '#3b82f6', labelKey: 'settings.subtitles.colorBlue' },
  { color: '#06b6d4', labelKey: 'settings.subtitles.colorCyan' },
  { color: '#22c55e', labelKey: 'settings.subtitles.colorGreen' },
  { color: '#ef4444', labelKey: 'settings.subtitles.colorRed' },
  { color: '#d946ef', labelKey: 'settings.subtitles.colorMagenta' },
  { color: '#000000', labelKey: 'settings.subtitles.colorBlack' },
] as const;
const PRESET_LABEL_KEYS = {
  classic: 'settings.subtitles.presetClassic',
  outline: 'settings.subtitles.presetOutline',
  shadow: 'settings.subtitles.presetShadow',
  yellow: 'settings.subtitles.presetYellow',
} as const;
const SIZE_LABEL_KEYS = {
  small: 'settings.subtitles.sizeSmall',
  medium: 'settings.subtitles.sizeMedium',
  large: 'settings.subtitles.sizeLarge',
  xlarge: 'settings.subtitles.sizeXLarge',
} as const;
const HEIGHT_LABEL_KEYS = {
  low: 'settings.subtitles.positionLow',
  raised: 'settings.subtitles.positionRaised',
  high: 'settings.subtitles.positionHigh',
} as const;
const BACKGROUND_LABEL_KEYS = {
  light: 'settings.subtitles.backgroundLight',
  normal: 'settings.subtitles.backgroundNormal',
  strong: 'settings.subtitles.backgroundStrong',
  solid: 'settings.subtitles.backgroundSolid',
} as const;
const EDGE_SIZE_LABEL_KEYS = {
  thin: 'settings.subtitles.edgeThin',
  medium: 'settings.subtitles.edgeMedium',
  thick: 'settings.subtitles.edgeThick',
} as const;
const WEIGHT_LABEL_KEYS = {
  normal: 'settings.subtitles.weightNormal',
  bold: 'settings.subtitles.weightBold',
  heavy: 'settings.subtitles.weightHeavy',
} as const;
const SEGMENT_COLUMNS: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' };

const expandShortHexColor = (color: string) => {
  const match = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  return match ? `#${match[1]}${match[1]}${match[2]}${match[2]}${match[3]}${match[3]}` : color.toLowerCase();
};

/** Contenu dépliable : replié, il ne reçoit ni le focus ni les lecteurs d'écran. */
const Reveal: React.FC<{ open: boolean; id?: string; children: React.ReactNode }> = ({ open, id, children }) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (ref.current) ref.current.inert = !open;
  }, [open]);

  return (
    <div
      ref={ref}
      id={id}
      aria-hidden={!open || undefined}
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
    >
      {/* Les marges négatives laissent la place aux contours de focus sans décaler le contenu. */}
      <div className="-mx-1 min-h-0 overflow-hidden px-1">
        <div className="pb-1">{children}</div>
      </div>
    </div>
  );
};

/** Valeur posée à la main : le curseur la met à jour pendant un glissement, sans rendu React. */
const LiveValue: React.FC<{ outputRef: React.RefObject<HTMLSpanElement>; text: string }> = ({ outputRef, text }) => {
  useLayoutEffect(() => {
    if (outputRef.current) outputRef.current.textContent = text;
  }, [outputRef, text]);

  return <span ref={outputRef} className="text-sm tabular-nums text-gray-400" />;
};

interface SegmentedProps<T extends string | number> {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onSelect: (value: T) => void;
}

function Segmented<T extends string | number>({ label, options, value, onSelect }: SegmentedProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`grid gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1 ${SEGMENT_COLUMNS[options.length] ?? 'grid-cols-2'}`}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(option.value)}
            className={`min-h-10 rounded-lg px-1.5 text-[13px] font-medium leading-tight transition-[background-color,color,transform] duration-150 active:scale-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white motion-reduce:transition-none ${selected
              ? 'bg-red-600 text-white shadow-sm shadow-black/40'
              : 'text-gray-300 hover:bg-white/10 hover:text-white'}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface RowProps {
  title: string;
  titleId?: string;
  keywords?: string;
  aside?: React.ReactNode;
  hint?: string;
  children?: React.ReactNode;
}

const Row: React.FC<RowProps> = ({ title, titleId, keywords, aside, hint, children }) => (
  <div data-settings-search-title data-settings-search-keywords={keywords}>
    <div className="flex min-h-8 items-center justify-between gap-3">
      <h4 id={titleId} className="text-sm font-medium text-white">{title}</h4>
      {aside}
    </div>
    {children}
    {hint && <p className="mt-2 text-xs leading-relaxed text-gray-500">{hint}</p>}
  </div>
);

interface ColorChoiceProps {
  label: string;
  value: string;
  onSelect: (hex: string) => void;
  pickerLayout: 'auto' | 'column';
}

const ColorChoice: React.FC<ColorChoiceProps> = ({ label, value, onSelect, pickerLayout }) => {
  const { t } = useTranslation();
  const pickerId = useId();
  const [pickerOpen, setPickerOpen] = useState(false);
  // La palette n'est montée qu'à sa première ouverture.
  const [pickerMounted, setPickerMounted] = useState(false);
  const isCustom = !COLOR_OPTIONS.some(({ color }) => color === value);
  const commitCustom = useCallback((hex: string) => onSelect(expandShortHexColor(hex)), [onSelect]);
  const swatchButton = (selected: boolean) => (
    `h-10 w-10 shrink-0 rounded-full border-2 p-[3px] transition-[border-color,transform] duration-150 active:scale-95 motion-reduce:transition-none ${FOCUS_RING} ${selected
      ? 'border-white'
      : 'border-transparent hover:border-white/40'}`
  );

  return (
    <>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {COLOR_OPTIONS.map(({ color, labelKey }) => (
          <button
            key={color}
            type="button"
            aria-label={t(labelKey)}
            aria-pressed={value === color}
            onClick={() => onSelect(color)}
            className={swatchButton(value === color)}
          >
            <span className="block h-full w-full rounded-full border border-white/25" style={{ backgroundColor: color }} />
          </button>
        ))}
        <button
          type="button"
          aria-label={t('settings.subtitles.colorCustom')}
          aria-expanded={pickerOpen}
          aria-controls={pickerId}
          onClick={() => {
            setPickerMounted(true);
            setPickerOpen((open) => !open);
          }}
          className={swatchButton(isCustom)}
        >
          <span
            className={`block h-full w-full rounded-full border border-white/25 ${isCustom ? '' : 'bg-[conic-gradient(from_180deg,#ef4444,#f59e0b,#22c55e,#06b6d4,#3b82f6,#d946ef,#ef4444)]'}`}
            style={isCustom ? { backgroundColor: value } : undefined}
          />
        </button>
      </div>
      <Reveal open={pickerOpen} id={pickerId}>
        {pickerMounted && (
          <BgColorPickerPanel
            committedHex={value}
            label={label}
            hint={t('settings.subtitles.customColorHint')}
            onCommit={commitCustom}
            layout={pickerLayout}
          />
        )}
      </Reveal>
    </>
  );
};

export const SubtitleStyleControls: React.FC<SubtitleStyleControlsProps> = ({
  preferences,
  onChange,
  onPreviewChange,
  onCommitPreview,
  onReset,
  density = 'full',
  footer,
}) => {
  const { t, i18n } = useTranslation();
  const compact = density === 'compact';
  const moreId = useId();
  const backgroundTitleId = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const [resetAnnouncement, setResetAnnouncement] = useState(0);
  const sizeOutputRef = useRef<HTMLSpanElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);
  const customFont = useCustomSubtitleFont();

  const formatPercent = useMemo(() => {
    const formatter = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 });
    return (ratio: number) => formatter.format(ratio);
  }, [i18n.language]);
  const formatSize = useCallback(
    (fontSizePx: number) => formatPercent(getSubtitleSizeRatio(fontSizePx)),
    [formatPercent],
  );
  const formatHeight = useCallback(
    (bottomOffsetPx: number) => formatPercent(bottomOffsetPx / 1080),
    [formatPercent],
  );

  // Pendant un glissement, l'aperçu est appliqué sans rendu React ; l'enregistrement suit au relâchement.
  const previewChange = useCallback((patch: SubtitlePreferencePatch) => {
    (onPreviewChange ?? onChange)(patch);
  }, [onChange, onPreviewChange]);
  const commitPreview = useCallback(() => onCommitPreview?.(), [onCommitPreview]);
  const previewSize = useCallback(
    (fontSizePx: number) => previewChange({ fontSizeMode: 'manual', fontSizePx }),
    [previewChange],
  );
  const previewHeight = useCallback(
    (bottomOffsetPx: number) => previewChange({ bottomOffsetPx }),
    [previewChange],
  );
  const selectColor = useCallback((color: string) => onChange({ color }), [onChange]);
  const selectEdgeColor = useCallback((edgeColor: string) => onChange({ edgeColor }), [onChange]);

  const handleFontFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Vider le champ permet de réimporter le même fichier.
    event.target.value = '';
    if (!file) return;
    if (await customFont.importFont(file)) onChange({ fontFamily: 'custom' });
  };

  const handleRemoveFont = async () => {
    await customFont.removeFont();
    if (preferences.fontFamily === 'custom') onChange({ fontFamily: DEFAULT_SUBTITLE_PREFERENCES.fontFamily });
  };

  const handleReset = () => {
    onReset();
    setResetAnnouncement((count) => count + 1);
  };

  const activePresetId = getActiveSubtitlePresetId(preferences);
  const isDefault = isDefaultSubtitleAppearance(preferences);
  const offCenter = Math.abs(preferences.positionXPercent - 50) > 0.5;
  const edgeActive = preferences.edgeStyle !== 'none';
  const pickerLayout = compact ? 'column' : 'auto';
  const chip = (selected: boolean) => (
    `min-h-10 rounded-lg border px-3 text-sm transition-[background-color,border-color,color,transform] duration-150 active:scale-[.97] motion-reduce:transition-none ${FOCUS_RING} ${selected
      ? 'border-red-500 bg-red-600/20 text-white'
      : 'border-white/10 bg-white/[0.04] text-gray-200 hover:bg-white/10 hover:text-white'}`
  );

  const resetButton = (
    <button
      type="button"
      onClick={handleReset}
      disabled={isDefault}
      className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-gray-300 transition-[background-color,color,opacity] duration-150 hover:bg-white/5 hover:text-white disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none ${FOCUS_RING}`}
    >
      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
      {t('common.reset')}
    </button>
  );

  const presetTiles = (
    <div className={`grid gap-2 ${compact ? 'grid-cols-4' : 'grid-cols-2 sm:grid-cols-4'}`}>
      {SUBTITLE_STYLE_PRESETS.map(({ id, patch }) => {
        const sample = { ...DEFAULT_SUBTITLE_PREFERENCES, ...patch };
        const active = activePresetId === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(patch)}
            className={`group rounded-xl text-center ${FOCUS_RING}`}
          >
            <span
              className={`flex h-14 items-center justify-center overflow-hidden rounded-xl border bg-[linear-gradient(135deg,#7c8794,#3f4650_55%,#aab2bb)] transition-[border-color,box-shadow,transform] duration-150 group-active:scale-[.97] motion-reduce:transition-none ${active
                ? 'border-red-500 shadow-[0_0_0_2px_rgba(239,68,68,.35)]'
                : 'border-white/10 group-hover:border-white/35'}`}
            >
              <span
                aria-hidden="true"
                className="rounded px-1.5 py-0.5 text-base leading-none"
                style={{
                  color: sample.color,
                  fontFamily: SUBTITLE_FONT_FAMILIES[preferences.fontFamily],
                  fontWeight: preferences.fontWeight,
                  backgroundColor: sample.backgroundEnabled ? `rgba(0,0,0,${sample.backgroundOpacity})` : 'transparent',
                  ...getSubtitleEdgeStyles(sample.edgeStyle, sample.edgeColor, sample.edgeSizePx, 0.75),
                }}
              >
                Aa
              </span>
            </span>
            <span className={`mt-1.5 block text-xs transition-colors duration-150 motion-reduce:transition-none ${active ? 'font-semibold text-white' : 'text-gray-400 group-hover:text-gray-200'}`}>
              {t(PRESET_LABEL_KEYS[id])}
            </span>
          </button>
        );
      })}
    </div>
  );

  const sizeSlider = (
    <SmoothRange
      label={t('settings.subtitles.textSize')}
      min={SUBTITLE_FONT_SIZE_RANGE.min}
      max={SUBTITLE_FONT_SIZE_RANGE.max}
      step={1}
      keyboardStep={1}
      value={preferences.fontSizePx}
      outputRef={sizeOutputRef}
      formatValue={formatSize}
      onPreview={previewSize}
      onCommit={commitPreview}
    />
  );

  const heightSlider = (
    <SmoothRange
      label={t('settings.subtitles.height')}
      min={SUBTITLE_BOTTOM_OFFSET_RANGE.min}
      max={SUBTITLE_BOTTOM_OFFSET_RANGE.max}
      step={5}
      keyboardStep={5}
      value={preferences.bottomOffsetPx}
      formatValue={formatHeight}
      onPreview={previewHeight}
      onCommit={commitPreview}
    />
  );

  const sizeRow = (
    <Row
      title={t('settings.subtitles.textSize')}
      keywords="taille,grand,petit,zoom,size"
      aside={<LiveValue outputRef={sizeOutputRef} text={formatSize(preferences.fontSizePx)} />}
      hint={compact ? undefined : t('settings.subtitles.textSizeHint')}
    >
      <div className="mt-2">
        <Segmented
          label={t('settings.subtitles.textSize')}
          options={SUBTITLE_SIZE_STEPS.map(({ id, fontSizePx }) => ({ value: fontSizePx, label: t(SIZE_LABEL_KEYS[id]) }))}
          value={preferences.fontSizePx}
          onSelect={(fontSizePx) => onChange({ fontSizeMode: 'manual', fontSizePx })}
        />
      </div>
      {!compact && <div className="mt-1">{sizeSlider}</div>}
    </Row>
  );

  const positionRow = (
    <Row
      // Dans les paramètres, la carte s'appelle déjà « Position ».
      title={t(compact ? 'settings.subtitles.position' : 'settings.subtitles.height')}
      keywords="position,hauteur,haut,bas,centre,height"
      aside={offCenter ? (
        <button type="button" className={TEXT_BUTTON} onClick={() => onChange({ positionXPercent: 50 })}>
          {t('settings.subtitles.recenter')}
        </button>
      ) : undefined}
      hint={compact ? undefined : t('settings.subtitles.positionHint')}
    >
      <div className="mt-2">
        <Segmented
          label={t('settings.subtitles.position')}
          options={SUBTITLE_HEIGHT_STEPS.map(({ id, bottomOffsetPx }) => ({ value: bottomOffsetPx, label: t(HEIGHT_LABEL_KEYS[id]) }))}
          value={preferences.bottomOffsetPx}
          onSelect={(bottomOffsetPx) => onChange({ bottomOffsetPx })}
        />
      </div>
      {!compact && <div className="mt-1">{heightSlider}</div>}
    </Row>
  );

  const opacityChoice = (
    <Segmented
      label={t('settings.subtitles.backgroundOpacity')}
      options={SUBTITLE_BACKGROUND_STEPS.map(({ id, backgroundOpacity }) => ({ value: backgroundOpacity, label: t(BACKGROUND_LABEL_KEYS[id]) }))}
      value={SUBTITLE_BACKGROUND_STEPS[getNearestStepIndex(
        preferences.backgroundOpacity,
        SUBTITLE_BACKGROUND_STEPS.map((step) => step.backgroundOpacity),
      )].backgroundOpacity}
      onSelect={(backgroundOpacity) => onChange({ backgroundOpacity })}
    />
  );

  const backgroundRow = (
    <Row
      title={t('settings.subtitles.background')}
      titleId={backgroundTitleId}
      keywords="fond,bandeau,opacité,background"
      aside={(
        <SettingsToggle
          checked={preferences.backgroundEnabled}
          onToggle={() => onChange({ backgroundEnabled: !preferences.backgroundEnabled })}
          aria-labelledby={backgroundTitleId}
        />
      )}
      hint={compact ? undefined : t('settings.subtitles.backgroundHint')}
    >
      {!compact && (
        <Reveal open={preferences.backgroundEnabled}>
          <div className="pt-2">{opacityChoice}</div>
        </Reveal>
      )}
    </Row>
  );

  const colorRow = (
    <Row title={t('settings.subtitles.textColor')} keywords="couleur,blanc,jaune,bleu,cyan,vert,rouge,magenta,noir,color">
      <div className="mt-2">
        <ColorChoice
          label={t('settings.subtitles.textColor')}
          value={preferences.color}
          onSelect={selectColor}
          pickerLayout={pickerLayout}
        />
      </div>
    </Row>
  );

  const fontRow = (
    <Row
      title={t('settings.subtitles.font')}
      keywords="police,dyslexie,lisibilité,lexend,atkinson,opendyslexic,arial,verdana,trebuchet,tahoma,serif,chasse fixe,importer,otf,ttf,woff,font"
      hint={t('settings.subtitles.fontHint')}
    >
      <div role="group" aria-label={t('settings.subtitles.font')} className="mt-2 flex flex-wrap gap-1.5">
        {FONT_OPTIONS.map(({ value, labelKey }) => (
          <button
            key={value}
            type="button"
            aria-pressed={preferences.fontFamily === value}
            onClick={() => onChange({ fontFamily: value })}
            className={chip(preferences.fontFamily === value)}
            style={{ fontFamily: SUBTITLE_FONT_FAMILIES[value] }}
          >
            {t(labelKey)}
          </button>
        ))}
        {customFont.font && (
          <button
            type="button"
            aria-pressed={preferences.fontFamily === 'custom'}
            onClick={() => onChange({ fontFamily: 'custom' })}
            className={`${chip(preferences.fontFamily === 'custom')} max-w-full truncate`}
            style={{ fontFamily: SUBTITLE_FONT_FAMILIES.custom }}
            title={customFont.font.name}
          >
            {customFont.font.name}
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <input
          ref={fontInputRef}
          type="file"
          accept={SUBTITLE_CUSTOM_FONT_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFontFile}
        />
        <button
          type="button"
          onClick={() => fontInputRef.current?.click()}
          disabled={customFont.busy}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg border border-dashed border-white/20 bg-white/[0.02] px-3 text-sm text-gray-200 transition-[background-color,border-color,color,transform] duration-150 hover:border-white/40 hover:bg-white/10 hover:text-white active:scale-[.97] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
        >
          {customFont.busy
            ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            : <Upload aria-hidden="true" className="h-4 w-4" />}
          {t(customFont.font ? 'settings.subtitles.customFontReplace' : 'settings.subtitles.customFontImport')}
        </button>
        {customFont.font && (
          <button
            type="button"
            onClick={() => void handleRemoveFont()}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-gray-400 transition-colors duration-150 hover:bg-white/5 hover:text-white motion-reduce:transition-none ${FOCUS_RING}`}
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
            {t('settings.subtitles.customFontRemove')}
          </button>
        )}
      </div>
      {customFont.error
        ? <p role="alert" className="mt-2 text-xs leading-relaxed text-red-400">{t(CUSTOM_FONT_ERROR_KEYS[customFont.error])}</p>
        : <p className="mt-2 text-xs leading-relaxed text-gray-500">{t('settings.subtitles.customFontHint')}</p>}
    </Row>
  );

  const weightRow = (
    <Row title={t('settings.subtitles.weight')} keywords="gras,épaisse,épaisseur,bold">
      <div className="mt-2">
        <Segmented
          label={t('settings.subtitles.weight')}
          options={SUBTITLE_WEIGHT_STEPS.map(({ id, fontWeight }) => ({ value: fontWeight, label: t(WEIGHT_LABEL_KEYS[id]) }))}
          value={SUBTITLE_WEIGHT_STEPS[getNearestStepIndex(
            preferences.fontWeight,
            SUBTITLE_WEIGHT_STEPS.map((step) => step.fontWeight),
          )].fontWeight}
          onSelect={(fontWeight) => onChange({ fontWeight })}
        />
      </div>
    </Row>
  );

  const edgeRow = (
    <Row title={t('settings.subtitles.edge')} keywords="contour,ombre,bordure,outline,shadow">
      <div className="mt-2">
        <Segmented
          label={t('settings.subtitles.edge')}
          options={EDGE_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
          value={preferences.edgeStyle}
          onSelect={(edgeStyle) => onChange({ edgeStyle })}
        />
      </div>
      <Reveal open={edgeActive}>
        <div className="space-y-3 pt-3">
          <div>
            <span className="mb-1.5 block text-xs text-gray-400">{t('settings.subtitles.edgeColorShort')}</span>
            <ColorChoice
              label={t('settings.subtitles.edgeColor')}
              value={preferences.edgeColor}
              onSelect={selectEdgeColor}
              pickerLayout={pickerLayout}
            />
          </div>
          <div>
            <span className="mb-1.5 block text-xs text-gray-400">{t('settings.subtitles.edgeSizeShort')}</span>
            <Segmented
              label={t('settings.subtitles.edgeSize')}
              options={SUBTITLE_EDGE_SIZE_STEPS.map(({ id, edgeSizePx }) => ({ value: edgeSizePx, label: t(EDGE_SIZE_LABEL_KEYS[id]) }))}
              value={SUBTITLE_EDGE_SIZE_STEPS[getNearestStepIndex(
                preferences.edgeSizePx,
                SUBTITLE_EDGE_SIZE_STEPS.map((step) => step.edgeSizePx),
              )].edgeSizePx}
              onSelect={(edgeSizePx) => onChange({ edgeSizePx })}
            />
          </div>
        </div>
      </Reveal>
    </Row>
  );

  const resetStatus = resetAnnouncement > 0 && (
    <p key={resetAnnouncement} role="status" aria-live="polite" className="sr-only">
      {t('settings.subtitles.resetAnnounced')}
    </p>
  );

  if (compact) {
    return (
      <div>
        <div className="flex min-h-9 items-center justify-between gap-3">
          <h4 className="text-sm font-medium text-white">{t('settings.subtitles.presets')}</h4>
          {resetButton}
        </div>
        {resetStatus}
        <div className="mt-2">{presetTiles}</div>
        <div className="mt-5 space-y-5">
          {sizeRow}
          {positionRow}
          {backgroundRow}
        </div>

        <button
          type="button"
          aria-expanded={moreOpen}
          aria-controls={moreId}
          onClick={() => setMoreOpen((open) => !open)}
          className={`mt-5 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm font-medium text-gray-200 transition-colors duration-150 hover:bg-white/10 hover:text-white motion-reduce:transition-none ${FOCUS_RING}`}
        >
          <span>{t(moreOpen ? 'settings.subtitles.less' : 'settings.subtitles.more')}</span>
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 motion-reduce:transition-none ${moreOpen ? 'rotate-180' : ''}`}
          />
        </button>
        <Reveal open={moreOpen} id={moreId}>
          <div className="pt-5">{colorRow}</div>
          <div className="pt-5">{fontRow}</div>
          <div className="pt-5">{weightRow}</div>
          <div className="pt-5">{edgeRow}</div>
          <Reveal open={preferences.backgroundEnabled}>
            <div className="pt-5">
              <Row title={t('settings.subtitles.backgroundOpacity')}>
                <div className="mt-2">{opacityChoice}</div>
              </Row>
            </div>
          </Reveal>
          <div className="pt-5">
            <Row title={t('settings.subtitles.fine')}>
              <span className="mt-2 block text-xs text-gray-400">{t('settings.subtitles.textSize')}</span>
              {sizeSlider}
              <span className="mt-1 block text-xs text-gray-400">{t('settings.subtitles.height')}</span>
              {heightSlider}
            </Row>
          </div>
          {footer && <div className="pt-4">{footer}</div>}
        </Reveal>
      </div>
    );
  }

  const card = 'rounded-2xl border border-white/10 bg-gray-900/35 p-5';
  const cardRows = 'mt-3 divide-y divide-white/[0.07] [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0';

  return (
    <div className="space-y-5">
      <div className={card}>
        <div className="flex min-h-9 items-center justify-between gap-3">
          <h3 className="font-semibold text-white">{t('settings.subtitles.presets')}</h3>
          {resetButton}
        </div>
        {resetStatus}
        <div className="mt-3">{presetTiles}</div>
      </div>

      <div className={card}>
        <h3 className="font-semibold text-white">{t('settings.subtitles.groupText')}</h3>
        <div className={cardRows}>
          {sizeRow}
          {colorRow}
          {fontRow}
          {weightRow}
        </div>
      </div>

      <div className={card}>
        <h3 className="font-semibold text-white">{t('settings.subtitles.groupReadability')}</h3>
        <div className={cardRows}>
          {backgroundRow}
          {edgeRow}
        </div>
      </div>

      <div className={card}>
        <h3 className="font-semibold text-white">{t('settings.subtitles.groupPosition')}</h3>
        <div className={cardRows}>
          {positionRow}
        </div>
      </div>
    </div>
  );
};
