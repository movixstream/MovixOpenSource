import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

// Fenêtre minimale stylée comme le site : `html { scroll-behavior: smooth }`
// (index.css) anime un défilement demandé en 'auto' ou par scrollTop, sauf si
// Lenis a posé `scroll-behavior: auto` en ligne. Seul 'instant' saute toujours.
const createPage = (startY: number, { lenis = null as unknown, reducedMotion = false } = {}) => {
  const state = { y: startY, animatedTo: [] as number[] };
  const root = {
    style: { scrollBehavior: '' },
    get scrollTop() { return state.y; },
    set scrollTop(top: number) { scroll(top, 'auto'); },
  };
  const scroll = (top: number, behavior: string) => {
    const animated = behavior === 'smooth' || (behavior === 'auto' && root.style.scrollBehavior !== 'auto');
    if (!animated) state.y = top;
    else if (top !== state.y) state.animatedTo.push(top);
  };
  const document = { documentElement: root, body: { scrollTop: 0 } };
  const window = {
    lenis,
    scrollTo: ({ top, behavior = 'auto' }: { top: number; behavior?: string }) => scroll(top, behavior),
    matchMedia: () => ({ matches: reducedMotion }),
  };
  const forceViewportTop = sourceFunction('src/App.tsx', 'forceViewportTop', { window, document });
  const scrollViewportToTop = sourceFunction('src/App.tsx', 'scrollViewportToTop', { window, document, forceViewportTop });
  const shouldAnimateScrollToTop = sourceFunction('src/App.tsx', 'shouldAnimateScrollToTop', { window });
  return { state, scrollViewportToTop, shouldAnimateScrollToTop };
};

test('sans Lenis, la remontée instantanée arrive en haut sans animation (issue #20)', () => {
  const page = createPage(4562);
  page.scrollViewportToTop('instant');
  assert.equal(page.state.y, 0);
  assert.deepEqual(page.state.animatedTo, []);
});

test('sans Lenis, la remontée fluide reste animée', () => {
  const page = createPage(4562);
  page.scrollViewportToTop('smooth');
  assert.deepEqual(page.state.animatedTo, [0]);
});

test('la remontée n’est animée que si le défilement fluide (Lenis) tourne', () => {
  assert.equal(createPage(0).shouldAnimateScrollToTop(), false);
  assert.equal(createPage(0, { lenis: {} }).shouldAnimateScrollToTop(), true);
  assert.equal(createPage(0, { lenis: {}, reducedMotion: true }).shouldAnimateScrollToTop(), false);
});
