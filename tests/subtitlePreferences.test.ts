import assert from 'node:assert/strict';
import test from 'node:test';

test('migrates the legacy HLS subtitle style without losing delay', async () => {
  const modulePath = '../src/utils/subtitlePreferences.ts';
  let preferencesModule: typeof import('../src/utils/subtitlePreferences.ts') | null = null;
  try {
    preferencesModule = await import(modulePath);
  } catch {
    // Intentional RED phase while the module is absent.
  }
  assert.ok(preferencesModule, 'subtitle preference helper must exist');

  const migrated = preferencesModule.normalizeSubtitlePreferences({
    fontSize: 1.5,
    backgroundOpacity: 0.4,
    color: 'yellow',
    delay: -1.5,
  });

  assert.equal(migrated.version, 3);
  assert.equal(migrated.fontSizeMode, 'manual');
  assert.equal(migrated.fontSizePx, 24);
  assert.equal(migrated.backgroundEnabled, true);
  assert.equal(migrated.backgroundOpacity, 0.4);
  assert.equal(migrated.color, '#fcd34d');
  assert.equal(migrated.delay, -1.5);
  assert.equal(migrated.bottomOffsetPx, 96);
  assert.equal(migrated.positionXPercent, 50);
});

test('normalizes corrupt and out-of-range subtitle fields', async () => {
  const { normalizeSubtitlePreferences, getRelativeLuminance } = await import('../src/utils/subtitlePreferences.ts');
  const normalized = normalizeSubtitlePreferences({
    fontSizeMode: 'broken',
    fontSizePx: 1000,
    bottomOffsetPx: -40,
    positionXPercent: 120,
    color: 'javascript:alert(1)',
    edgeStyle: 'glow',
    backgroundOpacity: 8,
    fontFamily: 'comic-sans',
    fontWeight: 'heavy',
    edgeColor: 'not-a-color',
    edgeSizePx: 99,
    delay: 100,
  });

  assert.equal(normalized.fontSizeMode, 'auto');
  assert.equal(normalized.fontSizePx, 48);
  assert.equal(normalized.bottomOffsetPx, 25);
  assert.equal(normalized.positionXPercent, 100);
  assert.equal(normalized.color, '#ffffff');
  assert.equal(normalized.edgeStyle, 'none');
  assert.equal(normalized.backgroundOpacity, 1);
  assert.equal(normalized.fontFamily, 'standard');
  assert.equal(normalized.fontWeight, 700);
  assert.equal(normalized.edgeColor, '#000000');
  assert.equal(normalized.edgeSizePx, 6);
  assert.equal(normalized.delay, 30);
  assert.equal(normalizeSubtitlePreferences({ color: '#000000' }).color, '#000000');
  assert.equal(getRelativeLuminance('#000000'), 0);
  assert.equal(getRelativeLuminance('#ffffff'), 1);
});

test('falls back safely when subtitle coordinates or background opacity are NaN', async () => {
  const { normalizeSubtitlePreferences } = await import('../src/utils/subtitlePreferences.ts');
  const normalized = normalizeSubtitlePreferences({
    bottomOffsetPx: Number.NaN,
    positionXPercent: Number.NaN,
    backgroundOpacity: Number.NaN,
  });

  assert.equal(normalized.bottomOffsetPx, 96);
  assert.equal(normalized.positionXPercent, 50);
  assert.equal(normalized.backgroundOpacity, 0.4);
  assert.equal(normalized.backgroundEnabled, true);
});

test('maps the logical subtitle width to the safe player width', async () => {
  const { getSubtitleSafeWidthCss } = await import('../src/utils/subtitlePreferences.ts');

  assert.equal(getSubtitleSafeWidthCss(100), 'calc(100% - 24px)');
  assert.equal(getSubtitleSafeWidthCss(50), 'calc(50% - 12px)');
  assert.equal(getSubtitleSafeWidthCss(0), 'calc(20% - 4.8px)');
});

test('realigns untouched version 2 defaults with the legacy HLS renderer', async () => {
  const { normalizeSubtitlePreferences } = await import('../src/utils/subtitlePreferences.ts');
  const normalized = normalizeSubtitlePreferences({
    version: 2,
    fontSizeMode: 'auto',
    fontSizePx: 32,
    bottomOffsetPx: 275,
  });

  assert.equal(normalized.version, 3);
  assert.equal(normalized.fontSizePx, 24);
  assert.equal(normalized.bottomOffsetPx, 96);
});

test('keeps every supported readability font while rejecting unknown values', async () => {
  const { normalizeSubtitlePreferences } = await import('../src/utils/subtitlePreferences.ts');
  for (const fontFamily of ['standard', 'atkinson', 'lexend', 'opendyslexic', 'arial', 'verdana', 'trebuchet', 'tahoma', 'serif', 'monospace', 'custom']) {
    assert.equal(normalizeSubtitlePreferences({ fontFamily }).fontFamily, fontFamily);
  }
  assert.equal(normalizeSubtitlePreferences({ fontFamily: 'unknown-font' }).fontFamily, 'standard');
});

test('keeps outline and shadow visually distinct with custom color and size', async () => {
  const { getSubtitleEdgeStyles } = await import('../src/utils/subtitlePreferences.ts');

  assert.deepEqual(getSubtitleEdgeStyles('outline', '#ef4444', 2, 1), {
    textShadow: 'none',
    WebkitTextStroke: '2px #ef4444',
    paintOrder: 'stroke fill',
  });
  assert.deepEqual(getSubtitleEdgeStyles('outline', '#06b6d4', 2, 0.44), {
    textShadow: 'none',
    WebkitTextStroke: '0.88px #06b6d4',
    paintOrder: 'stroke fill',
  });
  assert.deepEqual(getSubtitleEdgeStyles('shadow', '#ef4444', 2, 1), {
    textShadow: '0 2px 6px #ef4444, 0 0 3px #ef4444',
    WebkitTextStroke: '0 transparent',
  });
});

test('migrates legacy named font weights to adjustable numeric weights', async () => {
  const { normalizeSubtitlePreferences } = await import('../src/utils/subtitlePreferences.ts');
  assert.equal(normalizeSubtitlePreferences({ fontWeight: 'normal' }).fontWeight, 400);
  assert.equal(normalizeSubtitlePreferences({ fontWeight: 'bold' }).fontWeight, 700);
  assert.equal(normalizeSubtitlePreferences({ fontWeight: 615 }).fontWeight, 615);
});

test('scales subtitle reference values and respects cue bounds', async () => {
  const { DEFAULT_SUBTITLE_PREFERENCES, calculateSubtitlePlacement, getSubtitleResponsiveScale } = await import('../src/utils/subtitlePreferences.ts');
  const desktop = calculateSubtitlePlacement(DEFAULT_SUBTITLE_PREFERENCES, {
    width: 1920,
    height: 1080,
    blockWidth: 600,
    blockHeight: 80,
    controlsInset: 96,
  });
  assert.equal(desktop.scale, 1);
  assert.equal(desktop.fontSizePx, 24);
  assert.equal(desktop.bottomPx, 96);
  assert.equal(desktop.leftPx, 960);

  const phone = calculateSubtitlePlacement(DEFAULT_SUBTITLE_PREFERENCES, {
    width: 800,
    height: 450,
    blockWidth: 300,
    blockHeight: 52,
    controlsInset: 72,
  });
  assert.equal(Number(phone.scale.toFixed(3)), 0.417);
  assert.equal(Number(phone.fontSizePx.toFixed(2)), 10);
  assert.ok(phone.bottomPx >= 72);
  assert.equal(getSubtitleResponsiveScale(480, 270), 0.35);
  assert.equal(getSubtitleResponsiveScale(480, 270, 0.1), 0.25);
});

test('converts dragging to reference coordinates and clamps every edge', async () => {
  const { DEFAULT_SUBTITLE_PREFERENCES, preferencesFromDrag } = await import('../src/utils/subtitlePreferences.ts');
  const next = preferencesFromDrag(DEFAULT_SUBTITLE_PREFERENCES, {
    width: 960,
    height: 540,
    blockWidth: 360,
    blockHeight: 70,
    controlsInset: 80,
  }, -100, 900);
  assert.equal(next.positionXPercent, 20);
  assert.equal(next.bottomOffsetPx, 160);
});

test('snaps preview coordinates and keeps resize distance at zero past its anchor', async () => {
  const {
    getDirectionalResizeDistance,
    getSubtitleGuideSnap,
    scaleSubtitleFontSizeFromPointer,
  } = await import('../src/utils/subtitlePreferences.ts');

  const firstQuarter = getSubtitleGuideSnap(248, 1000, 10);
  assert.equal(firstQuarter?.index, 0);
  assert.equal(firstQuarter?.positionPx, 250);

  const firstThird = getSubtitleGuideSnap(338, 1000, 10);
  assert.equal(firstThird?.index, 1);
  assert.equal(Number(firstThird?.positionPx.toFixed(2)), 333.33);
  assert.equal(getSubtitleGuideSnap(290, 1000, 10), null);

  assert.equal(scaleSubtitleFontSizeFromPointer(24, 100, 150), 36);
  assert.equal(scaleSubtitleFontSizeFromPointer(24, 100, 50), 12);
  assert.equal(scaleSubtitleFontSizeFromPointer(40, 100, 200), 48);
  assert.equal(scaleSubtitleFontSizeFromPointer(24, 100, 101), 24);
  assert.equal(scaleSubtitleFontSizeFromPointer(24, 100, 104), 25);
  assert.equal(getDirectionalResizeDistance(50, 0, 100, 0, 1, 0, 80, 60), 0);
  assert.equal(getDirectionalResizeDistance(20, 20, 100, 100, 1, 1, 80, 60), 0);
  assert.equal(getDirectionalResizeDistance(180, 160, 100, 100, 1, 1, 80, 60), 100);
});

test('offers one-tap choices that contain every default and survive normalization', async () => {
  const {
    DEFAULT_SUBTITLE_PREFERENCES,
    normalizeSubtitlePreferences,
    SUBTITLE_BACKGROUND_STEPS,
    SUBTITLE_EDGE_SIZE_STEPS,
    SUBTITLE_HEIGHT_STEPS,
    SUBTITLE_SIZE_STEPS,
    SUBTITLE_WEIGHT_STEPS,
  } = await import('../src/utils/subtitlePreferences.ts');

  const sizes = SUBTITLE_SIZE_STEPS.map((step) => step.fontSizePx);
  const heights = SUBTITLE_HEIGHT_STEPS.map((step) => step.bottomOffsetPx);
  const opacities = SUBTITLE_BACKGROUND_STEPS.map((step) => step.backgroundOpacity);
  const edgeSizes = SUBTITLE_EDGE_SIZE_STEPS.map((step) => step.edgeSizePx);
  const weights = SUBTITLE_WEIGHT_STEPS.map((step) => step.fontWeight);

  assert.ok(sizes.includes(DEFAULT_SUBTITLE_PREFERENCES.fontSizePx));
  assert.ok(heights.includes(DEFAULT_SUBTITLE_PREFERENCES.bottomOffsetPx));
  assert.ok(opacities.includes(DEFAULT_SUBTITLE_PREFERENCES.backgroundOpacity));
  assert.ok(edgeSizes.includes(DEFAULT_SUBTITLE_PREFERENCES.edgeSizePx));
  assert.ok(weights.includes(DEFAULT_SUBTITLE_PREFERENCES.fontWeight));

  for (const fontSizePx of sizes) assert.equal(normalizeSubtitlePreferences({ fontSizePx }).fontSizePx, fontSizePx);
  for (const bottomOffsetPx of heights) assert.equal(normalizeSubtitlePreferences({ bottomOffsetPx }).bottomOffsetPx, bottomOffsetPx);
  for (const backgroundOpacity of opacities) assert.equal(normalizeSubtitlePreferences({ backgroundOpacity }).backgroundOpacity, backgroundOpacity);
  for (const edgeSizePx of edgeSizes) assert.equal(normalizeSubtitlePreferences({ edgeSizePx }).edgeSizePx, edgeSizePx);
  for (const fontWeight of weights) assert.equal(normalizeSubtitlePreferences({ fontWeight }).fontWeight, fontWeight);
});

test('shows the nearest choice for stored in-between values', async () => {
  const { getNearestStepIndex } = await import('../src/utils/subtitlePreferences.ts');

  assert.equal(getNearestStepIndex(615, [400, 700, 900]), 1);
  assert.equal(getNearestStepIndex(100, [400, 700, 900]), 0);
  assert.equal(getNearestStepIndex(880, [400, 700, 900]), 2);
  assert.equal(getNearestStepIndex(0.6, [0.25, 0.4, 0.7, 1]), 2);
  assert.equal(getNearestStepIndex(Number.NaN, [1, 2, 4]), 0);
});

test('reads the text size as a share of the normal size instead of pixels', async () => {
  const { getSubtitleSizeRatio } = await import('../src/utils/subtitlePreferences.ts');

  assert.equal(getSubtitleSizeRatio(24), 1);
  assert.equal(getSubtitleSizeRatio(18), 0.75);
  assert.equal(getSubtitleSizeRatio(36), 1.5);
  assert.equal(getSubtitleSizeRatio(8), 0.33);
  assert.equal(getSubtitleSizeRatio(48), 2);
  assert.equal(getSubtitleSizeRatio(Number.NaN), 1);
});

test('ready-made styles are recognised and leave size, position and font alone', async () => {
  const {
    DEFAULT_SUBTITLE_PREFERENCES,
    getActiveSubtitlePresetId,
    normalizeSubtitlePreferences,
    SUBTITLE_STYLE_PRESETS,
  } = await import('../src/utils/subtitlePreferences.ts');
  const personal = normalizeSubtitlePreferences({
    ...DEFAULT_SUBTITLE_PREFERENCES,
    fontSizeMode: 'manual',
    fontSizePx: 30,
    bottomOffsetPx: 220,
    positionXPercent: 40,
    fontFamily: 'lexend',
    fontWeight: 400,
    delay: 1.5,
  });

  assert.equal(getActiveSubtitlePresetId(DEFAULT_SUBTITLE_PREFERENCES), 'classic');
  assert.deepEqual(SUBTITLE_STYLE_PRESETS.map((preset) => preset.id), ['classic', 'outline', 'shadow', 'yellow']);

  for (const preset of SUBTITLE_STYLE_PRESETS) {
    const styled = normalizeSubtitlePreferences({ ...personal, ...preset.patch });
    assert.equal(getActiveSubtitlePresetId(styled), preset.id);
    assert.equal(styled.fontSizePx, 30);
    assert.equal(styled.bottomOffsetPx, 220);
    assert.equal(styled.positionXPercent, 40);
    assert.equal(styled.fontFamily, 'lexend');
    assert.equal(styled.fontWeight, 400);
    assert.equal(styled.delay, 1.5);
  }

  assert.equal(getActiveSubtitlePresetId({ ...DEFAULT_SUBTITLE_PREFERENCES, color: '#22c55e' }), null);
  assert.equal(getActiveSubtitlePresetId({ ...DEFAULT_SUBTITLE_PREFERENCES, backgroundOpacity: 0.7 }), null);
});

test('keeps the sync delay only for the video it was set on', async () => {
  const {
    isSubtitleDelayScopedTo,
    rememberSubtitleDelayScope,
    SUBTITLE_DELAY_SCOPE_STORAGE_KEY,
  } = await import('../src/utils/subtitlePreferences.ts');
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };

  // Rien de retenu : un décalage hérité d'une ancienne vidéo ne s'applique pas.
  assert.equal(isSubtitleDelayScopedTo('movie:603', 1.5, storage), false);

  rememberSubtitleDelayScope('movie:603', 1.5, storage);
  assert.equal(isSubtitleDelayScopedTo('movie:603', 1.5, storage), true);
  // Vidéo suivante : on repart de zéro.
  assert.equal(isSubtitleDelayScopedTo('tv:1399:1:2', 1.5, storage), false);
  // Même vidéo, mais valeur venue d'ailleurs (autre appareil) : elle ne compte pas.
  assert.equal(isSubtitleDelayScopedTo('movie:603', -2, storage), false);

  // Sans identifiant de contenu, rien n'est retenu.
  rememberSubtitleDelayScope(null, 3, storage);
  assert.equal(isSubtitleDelayScopedTo(null, 3, storage), false);
  assert.equal(isSubtitleDelayScopedTo('movie:603', 1.5, storage), true);

  values.set(SUBTITLE_DELAY_SCOPE_STORAGE_KEY, '{broken');
  assert.equal(isSubtitleDelayScopedTo('movie:603', 1.5, storage), false);
  assert.equal(isSubtitleDelayScopedTo('movie:603', 1.5, null), false);
});

test('keeps the sync delay out of the appearance reset', async () => {
  const {
    DEFAULT_SUBTITLE_PREFERENCES,
    isDefaultSubtitleAppearance,
    resetSubtitleAppearance,
  } = await import('../src/utils/subtitlePreferences.ts');

  assert.equal(isDefaultSubtitleAppearance({ ...DEFAULT_SUBTITLE_PREFERENCES, delay: 2 }), true);
  assert.equal(isDefaultSubtitleAppearance({ ...DEFAULT_SUBTITLE_PREFERENCES, fontSizeMode: 'manual' }), true);
  assert.equal(isDefaultSubtitleAppearance({ ...DEFAULT_SUBTITLE_PREFERENCES, fontSizePx: 30 }), false);
  assert.equal(isDefaultSubtitleAppearance({ ...DEFAULT_SUBTITLE_PREFERENCES, positionXPercent: 40 }), false);

  const reset = resetSubtitleAppearance({ ...DEFAULT_SUBTITLE_PREFERENCES, fontSizePx: 30, color: '#22c55e', delay: -2 });
  assert.equal(isDefaultSubtitleAppearance(reset), true);
  assert.equal(reset.delay, -2);
});
