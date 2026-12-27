/**
 * Navigation directionnelle à la télécommande pour l'appli TV webOS.
 * Portage léger de `src/utils/tvSpatialNav.ts` (même logique géométrique)
 * pour le bundle autonome `tv.html`.
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Candidate {
  el: HTMLElement;
  rect: Rect;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[role="button"]:not([aria-disabled="true"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const PERPENDICULAR_PENALTY = 3;
const HEADER_HEIGHT = 96;

function centerOf(rect: Rect): { x: number; y: number } {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
}

function isInDirection(origin: Rect, candidate: Rect, direction: Direction): boolean {
  switch (direction) {
    case 'up': return candidate.bottom <= origin.top + 1;
    case 'down': return candidate.top >= origin.bottom - 1;
    case 'left': return candidate.right <= origin.left + 1;
    case 'right': return candidate.left >= origin.right - 1;
  }
}

function distanceScore(origin: Rect, candidate: Rect, direction: Direction): number {
  const o = centerOf(origin);
  const c = centerOf(candidate);
  const dx = c.x - o.x;
  const dy = c.y - o.y;
  const horizontal = direction === 'left' || direction === 'right';
  const along = Math.abs(horizontal ? dx : dy);
  const across = Math.abs(horizontal ? dy : dx);
  return along + across * PERPENDICULAR_PENALTY;
}

function pickBest(origin: Rect, candidates: Candidate[], direction: Direction): Candidate | null {
  let best: Candidate | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (!isInDirection(origin, candidate.rect, direction)) continue;
    const score = distanceScore(origin, candidate.rect, direction);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function isVisible(el: HTMLElement, rect: DOMRect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (el.hasAttribute('inert')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none') return false;
  if (style.pointerEvents === 'none') return false;
  return true;
}

function isInSearchZone(rect: DOMRect): boolean {
  const w = window.innerWidth;
  const h = window.innerHeight;
  return rect.bottom >= -h && rect.top <= h * 2 && rect.right >= -w && rect.left <= w * 2;
}

function getFocusables(root: ParentNode = document): Candidate[] {
  const nodes = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const out: Candidate[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const rect = el.getBoundingClientRect();
    if (!isVisible(el, rect)) continue;
    if (!isInSearchZone(rect)) continue;
    out.push({
      el,
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    });
  }
  return out;
}

/** Amène l'élément focalisé à l'écran, en défilant sa rangée horizontale si besoin. */
export function revealFocused(el: HTMLElement): void {
  const row = el.closest('[data-row]') as HTMLElement | null;
  if (row) {
    const rowRect = row.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const margin = 32;
    if (elRect.left < rowRect.left + margin) {
      row.scrollLeft -= (rowRect.left + margin - elRect.left);
    } else if (elRect.right > rowRect.right - margin) {
      row.scrollLeft += (elRect.right - rowRect.right + margin);
    }
  }
  const rect = el.getBoundingClientRect();
  if (rect.top < HEADER_HEIGHT) {
    window.scrollBy(0, rect.top - HEADER_HEIGHT - 16);
  } else if (rect.bottom > window.innerHeight - 24) {
    window.scrollBy(0, rect.bottom - window.innerHeight + 32);
  }
}

export function focusFirst(root: ParentNode = document): void {
  const preferred = root.querySelector<HTMLElement>('[data-autofocus]');
  if (preferred) {
    preferred.focus({ preventScroll: true });
    revealFocused(preferred);
    return;
  }
  const first = root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
  if (first) {
    first.focus({ preventScroll: true });
    revealFocused(first);
  }
}

const DIRECTION_BY_KEY: Record<string, Direction> = Object.assign(Object.create(null) as Record<string, Direction>, {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
});

function isBackKey(event: KeyboardEvent): boolean {
  return event.key === 'Escape' || event.key === 'GoBack' || event.key === 'BrowserBack'
    || event.keyCode === 461 || event.keyCode === 10009;
}

export function initSpatialNav(onBack: () => void): () => void {
  const handler = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    // Le lecteur plein écran gère lui-même les touches (lecture, seek, Retour).
    if (document.documentElement.classList.contains('tv-player-active')) return;

    if (isBackKey(event)) {
      event.preventDefault();
      onBack();
      return;
    }

    const active = document.activeElement;
    const activeTag = active instanceof HTMLElement ? active.tagName : '';

    if (event.key === 'Enter') {
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      if (active instanceof HTMLElement && active !== document.body) {
        event.preventDefault();
        active.click();
      }
      return;
    }

    const direction = DIRECTION_BY_KEY[event.key];
    if (!direction) return;

    if (activeTag === 'SELECT' || activeTag === 'TEXTAREA') return;
    if (activeTag === 'INPUT' && (direction === 'left' || direction === 'right')) return;

    const focusables = getFocusables();
    if (focusables.length === 0) return;

    if (!(active instanceof HTMLElement) || active === document.body) {
      event.preventDefault();
      focusables[0].el.focus({ preventScroll: true });
      revealFocused(focusables[0].el);
      return;
    }

    const originRect = active.getBoundingClientRect();
    const candidates = focusables.filter((candidate) => candidate.el !== active);
    const best = pickBest(
      { left: originRect.left, top: originRect.top, right: originRect.right, bottom: originRect.bottom },
      candidates,
      direction,
    );

    if (best) {
      event.preventDefault();
      best.el.focus({ preventScroll: true });
      revealFocused(best.el);
      return;
    }

    if (direction === 'up' || direction === 'down') {
      event.preventDefault();
      window.scrollBy(0, (direction === 'down' ? 1 : -1) * window.innerHeight * 0.6);
    }
  };

  document.addEventListener('keydown', handler, true);
  return () => document.removeEventListener('keydown', handler, true);
}
