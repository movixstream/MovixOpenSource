/**
 * Télécommande : les flèches vont à l'élément `[data-f]` le plus proche dans
 * la direction demandée, dans la dernière couche `[data-layer]` ouverte.
 * `[data-row]` : bande horizontale qui se souvient de son dernier élément ; avec
 * `[data-wrap]`, elle peut passer à la ligne : Haut et Bas vont d'une ligne à l'autre.
 * `[data-sx]` / `[data-sy]` : zones qui défilent pour suivre le focus ; avec
 * `[data-pin]`, la carte choisie reste calée à gauche, et la bande jamais visitée s'ouvre sur sa première carte. `data-sy` : `row` (le
 * bloc `[data-block]` se cale à `data-off` px du haut) ou un nombre (la carte).
 * `[data-edge]` : la bande ne glisse que pour montrer l'élément entier, à tant de px du bord droit.
 * `[data-memo]` : colonne qui se souvient de son dernier élément ;
 * `[data-left]` / `[data-right]` : où aller en sortant de ce côté.
 * `[data-col]` : colonne dont Haut et Bas ne sortent pas.
 * `[data-late]` : jamais choisi d'office, le temps que la page arrive.
 * `[data-hold]` : OK n'agit qu'une fois relâché ; gardé appuyé, il envoie `contextmenu`, comme le clic droit.
 */
export const KEY = { left: 37, up: 38, right: 39, down: 40, ok: 13, back: 461, play: 415, pause: 19, stop: 413, channelUp: 33, channelDown: 34, rewind: 412, forward: 417, next: 425, toggle: 10252 };
type Handler = (code: number, e: KeyboardEvent) => boolean;
const handlers: Handler[] = [];
/** Gestionnaire prioritaire tant qu'il est en place ; rend la fonction qui le retire. */
export function onKeys(h: Handler): () => void {
  handlers.push(h);
  return () => {
    handlers.splice(handlers.indexOf(h), 1);
  };
}

const last = new WeakMap<Element, HTMLElement>();
const layer = (): HTMLElement => {
  const all = document.querySelectorAll<HTMLElement>('[data-layer]');
  return all[all.length - 1] || document.body;
};
export const current = (): HTMLElement | null => {
  const a = document.activeElement as HTMLElement | null;
  return a && a !== document.body && a.hasAttribute('data-f') ? a : null;
};

const glides = new WeakMap<Element, any>();
const GLIDE_MS = 200;
/** Défilement doux fait à la main : celui du navigateur n'avance pas quand la page se croit cachée. */
function glide(el: HTMLElement, side: 'scrollTop' | 'scrollLeft', to: number): void {
  clearInterval(glides.get(el));
  const from = el[side];
  const start = Date.now();
  const timer = setInterval(() => {
    const p = Math.min(1, (Date.now() - start) / GLIDE_MS);
    el[side] = from + (to - from) * (1 - Math.pow(1 - p, 3));
    if (p === 1) clearInterval(timer);
  }, 16);
  glides.set(el, timer);
}

function scrollFor(el: HTMLElement): void {
  const sx = el.closest<HTMLElement>('[data-sx]');
  if (sx) {
    const r = el.getBoundingClientRect();
    const box = sx.getBoundingClientRect();
    const pad = Number(sx.dataset.sx) || 0;
    const x = r.left - box.left + sx.scrollLeft;
    const want = Math.max(0, x - pad);
    // La carte choisie reste entière à l'écran, avec la suivante visible.
    if (sx.hasAttribute('data-pin')) glide(sx, 'scrollLeft', want);
    else if (x - pad < sx.scrollLeft) glide(sx, 'scrollLeft', want);
    else {
      const end = x + r.width + (Number(sx.dataset.edge) || r.width) - box.width;
      if (end > sx.scrollLeft) glide(sx, 'scrollLeft', end);
    }
  }
  const sy = el.closest<HTMLElement>('[data-sy]');
  if (sy) {
    // `data-sy` sans valeur devient « true » dans la page.
    const mode = sy.dataset.sy === 'true' ? '' : sy.dataset.sy;
    const block = (mode === 'row' && el.closest<HTMLElement>('[data-block]')) || el;
    const r = block.getBoundingClientRect();
    const box = sy.getBoundingClientRect();
    const y = r.top - box.top + sy.scrollTop;
    const off = Number(mode === 'row' ? block.dataset.off || sy.dataset.off || 0 : mode);
    if (mode) glide(sy, 'scrollTop', Math.max(0, y - off));
    else {
      const margin = Math.max(60, (box.height - r.height) / 3);
      if (y - margin < sy.scrollTop) glide(sy, 'scrollTop', Math.max(0, y - margin));
      else if (y + r.height + margin > sy.scrollTop + box.height) glide(sy, 'scrollTop', y + r.height + margin - box.height);
    }
  }
}

function remember(el: HTMLElement): void {
  for (let p: Element | null = el.closest('[data-row],[data-memo]'); p; p = p.parentElement && p.parentElement.closest('[data-row],[data-memo]')) last.set(p, el);
}
/** Entre dans une zone : son dernier élément si elle s'en souvient, sinon le premier. */
export function enter(zone: HTMLElement | null): boolean {
  if (!zone) return false;
  const old = last.get(zone);
  if (old && old.isConnected && zone.contains(old)) return focus(old);
  if (zone.hasAttribute('data-memo')) return focus(zone.querySelector<HTMLElement>('[data-current]') || usable(zone)[0]);
  const first = usable(zone)[0];
  const row = first && first.closest('[data-row]');
  return focus((row && row.querySelector<HTMLElement>('[data-current]')) || first);
}
export const inRail = () => {
  const c = current();
  return !!c && !!c.closest('[data-rail]');
};
export const focusRail = () => focusMenu(layer());

export function focus(el: HTMLElement | null | undefined): boolean {
  if (!el) return false;
  el.focus({ preventScroll: true });
  remember(el);
  if (!el.closest('[data-rail]')) last.set(layer(), el);
  scrollFor(el);
  return true;
}
const usable = (root: ParentNode) =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-f]')).filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
  });
/** Focus de départ : l'élément `[data-auto]`, sinon le premier. Jamais le menu : le contenu n'est pas encore là. */
export function focusDefault(root: HTMLElement = layer()): boolean {
  const all = usable(root).filter((e) => !e.closest('[data-rail],[data-late]'));
  return focus(all.filter((e) => e.hasAttribute('data-auto'))[0] || all.filter((e) => e.hasAttribute('data-current'))[0] || all[0]);
}
const focusMenu = (top: HTMLElement) => focus(top.querySelector<HTMLElement>('[data-rail] [data-current]') || top.querySelector<HTMLElement>('[data-rail] [data-f]'));
/** Remet le focus s'il s'est perdu (élément retiré, couche ouverte ou fermée). */
export function keepFocus(): void {
  const top = layer();
  const cur = current();
  if (cur && top.contains(cur)) return;
  const old = last.get(top);
  if (old && old.isConnected && old.offsetWidth) focus(old);
  else focusDefault(top);
}

export function move(code: number): boolean {
  const top = layer();
  const cur = current();
  if (!cur || !top.contains(cur)) {
    keepFocus();
    // Page vide ou en chargement : il reste le menu.
    return !!current() || focusMenu(top);
  }
  const horizontal = code === KEY.left || code === KEY.right;
  const from = cur.getBoundingClientRect();
  const row = cur.closest('[data-row]');
  const rail = cur.closest('[data-rail]');
  if (rail && horizontal) {
    if (code === KEY.left) return false;
    const old = last.get(top);
    return old && old.isConnected ? focus(old) : focusDefault(top);
  }
  const side = horizontal ? cur.closest<HTMLElement>(code === KEY.left ? '[data-left]' : '[data-right]') : null;
  const exit = side && top.querySelector<HTMLElement>(side.getAttribute(code === KEY.left ? 'data-left' : 'data-right')!);
  const col = horizontal ? null : cur.closest('[data-col]');
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const e of usable(top)) {
    if (e === cur || !!e.closest('[data-rail]') !== !!rail) continue;
    const sameRow = !!row && e.closest('[data-row]') === row;
    if (row && sameRow !== horizontal && !(sameRow && row.hasAttribute('data-wrap'))) continue;
    if ((side && !side.contains(e)) || (col && !col.contains(e))) continue;
    const r = e.getBoundingClientRect();
    let gap: number;
    let aside: number;
    if (horizontal) {
      gap = code === KEY.right ? r.left - from.right : from.left - r.right;
      aside = Math.max(0, r.top - from.bottom, from.top - r.bottom);
      if (gap < -from.width / 2 || (!sameRow && aside > 0)) continue;
      if (code === KEY.right ? r.left <= from.left : r.left >= from.left) continue;
    } else {
      gap = code === KEY.down ? r.top - from.bottom : from.top - r.bottom;
      aside = Math.max(0, r.left - from.right, from.left - r.right);
      if (gap < -Math.min(from.height, r.height) / 2) continue;
    }
    const s = Math.max(0, gap) + aside * (horizontal ? 3 : 0.2) + Math.abs(horizontal ? r.top - from.top : r.left - from.left) * 0.05;
    if (s < score) {
      score = s;
      best = e;
    }
  }
  if (!best && exit) return enter(exit);
  if (!best) {
    if (code !== KEY.left) return false;
    return focusMenu(top);
  }
  const target = best.closest('[data-row]');
  if (target && target !== row && !horizontal) {
    const old = last.get(target);
    if (old && old.isConnected && target.contains(old)) best = old;
    else best = target.querySelector<HTMLElement>('[data-current]') || (target.hasAttribute('data-pin') ? usable(target)[0] : null) || best;
  }
  return focus(best);
}

const HOLD_MS = 500;
/** OK appuyé sur un élément `[data-hold]`, jusqu'à ce qu'il soit relâché ; `done` : l'appui long est parti. */
interface Held {
  el: HTMLElement;
  timer: any;
  done: boolean;
}
let held: Held | null = null;
function release(): Held | null {
  const was = held;
  if (was) clearTimeout(was.timer);
  held = null;
  return was;
}
function hold(el: HTMLElement): void {
  const now: Held = { el, timer: 0, done: false };
  held = now;
  now.timer = setTimeout(() => {
    now.done = true;
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }, HOLD_MS);
}
function press(el: HTMLElement): void {
  el.classList.add('down');
  setTimeout(() => el.classList.remove('down'), 110);
  el.click();
}

let pressed = 0;
/** Ni touche, ni pointeur, ni molette depuis [time] : l'écran peut encore choisir où se pose le focus. */
export const untouched = (time: number) => pressed < time;

export function install(back: () => void): void {
  window.addEventListener('keydown', (e) => {
    pressed = Date.now();
    if (e.keyCode !== KEY.ok) release();
    const field = e.target as HTMLInputElement;
    // Un champ n'est en cours de saisie qu'après OK (`Field`).
    const input = field.tagName === 'INPUT' && !field.readOnly;
    const code = e.keyCode === 27 || (e.keyCode === 8 && !input) ? KEY.back : e.keyCode;
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i](code, e)) {
        e.preventDefault();
        return;
      }
    }
    if (code === KEY.back) back();
    else if (code >= 37 && code <= 40) {
      if (input && (code === KEY.left || code === KEY.right)) return;
      move(code);
    } else if (code === KEY.ok) {
      if (input) return;
      const cur = current();
      if (held) {
        // Touche gardée appuyée : la télé répète l'appui.
      } else if (!cur || !layer().contains(cur)) keepFocus();
      else if (!cur.hasAttribute('data-hold')) press(cur);
      else hold(cur);
    } else return;
    e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    const was = e.keyCode === KEY.ok && release();
    if (was && !was.done && was.el.isConnected && layer().contains(was.el)) press(was.el);
  });
  // Télécommande à pointeur : même appui long ; le clic qui le termine ne compte pas.
  window.addEventListener('mousedown', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-hold]');
    if (el && !e.button) hold(el);
  });
  window.addEventListener('mouseup', () => setTimeout(release, 0));
  window.addEventListener('click', (e) => {
    const was = release();
    if (was && was.done) e.stopPropagation();
  }, true);
  // Télécommande à pointeur : survoler, c'est choisir.
  const hover = (target: Element | null) => {
    const el = target && target.closest<HTMLElement>('[data-f]');
    if (el && layer().contains(el) && el !== current()) {
      el.focus({ preventScroll: true });
      remember(el);
      if (!el.closest('[data-rail]')) last.set(layer(), el);
    }
  };
  let x = -1;
  let y = -1;
  window.addEventListener('mouseover', (e) => {
    // Pointeur immobile : c'est la page qui a défilé dessous, le choix reste aux flèches.
    if (e.clientX === x && e.clientY === y) return;
    hover(e.target as Element);
  });
  window.addEventListener('mousemove', (e) => {
    if (e.clientX !== x || e.clientY !== y) pressed = Date.now();
    x = e.clientX;
    y = e.clientY;
  });
  // Molette : la zone sous le pointeur défile, puis la ligne arrivée dessous est choisie.
  window.addEventListener('wheel', (e) => {
    pressed = Date.now();
    const from = e.target as Element;
    if (!layer().contains(from)) return;
    const step = e.deltaMode ? 100 : 1;
    const sy = from.closest('[data-sy]');
    const sx = from.closest('[data-sx]');
    [sx, sy].forEach((zone) => zone && clearInterval(glides.get(zone)));
    if (e.deltaY && sy) sy.scrollTop += e.deltaY * step;
    else if (sx) sx.scrollLeft += (e.deltaX || e.deltaY) * step;
    hover(document.elementFromPoint(e.clientX, e.clientY));
  });
}
