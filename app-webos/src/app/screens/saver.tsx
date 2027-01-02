import { useEffect, useState } from 'preact/hooks';
import { onKeys } from '../lib/focus';
import { tmdbLang, uiLang } from '../lib/i18n';
import * as nav from '../lib/nav';
import { ROWS } from '../lib/rows';
import { prefs, useStore } from '../lib/store';
import { image, Item, keyOf, list } from '../lib/tmdb';
import wordmark from '../ui/wordmark.svg';
import { bgImage } from '../ui/parts';

const SLIDE = 8000;
let last = Date.now();
['keydown', 'mousemove', 'click'].forEach((name) => window.addEventListener(name, () => (last = Date.now()), true));
/** Écrans qui lisent une vidéo. */
export const PLAYING = ['player', 'trailer', 'channel'];
const busy = () => document.hidden || nav.routes().some((r) => PLAYING.indexOf(r.name) >= 0);

const Show = () => {
  const [items, setItems] = useState<Item[]>([]);
  const [n, setN] = useState(0);
  const [time, setTime] = useState(new Date());
  useEffect(() => {
    let alive = true;
    Promise.all(['tendances', 'films-selection', 'series-selection'].filter((id) => ROWS[id]).map((id) => list(ROWS[id]).then((p) => p.items, () => []))).then((all) => {
      const seen = new Set<string>();
      const found = ([] as Item[]).concat(...all).filter((i) => i.backdrop && !seen.has(keyOf(i)) && seen.add(keyOf(i)));
      for (let i = found.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [found[i], found[j]] = [found[j], found[i]];
      }
      if (alive) setItems(found);
    });
    const clock = setInterval(() => setTime(new Date()), 5000);
    return () => {
      alive = false;
      clearInterval(clock);
    };
  }, []);
  useEffect(() => {
    if (items.length < 2) return;
    // La suivante est chargée d'avance ; en panne, l'image en place reste.
    const next = new Image();
    let ready = false;
    next.onload = () => (ready = true);
    next.src = image(items[(n + 1) % items.length].backdrop, 'w1280');
    const timer = setInterval(() => ready && setN(n + 1), SLIDE);
    return () => clearInterval(timer);
  }, [items, n]);
  // La précédente reste dessous pendant le fondu.
  const shown = items.length ? (n ? [n - 1, n] : [0]) : [];
  return (
    <div class="saver">
      {shown.map((k) => (
        <div class="sl" key={k} style={{ ...bgImage(image(items[k % items.length].backdrop, 'w1280')), transformOrigin: k % 2 ? '70% 60%' : '30% 40%' }} />
      ))}
      <div class="hh ck">{time.toLocaleTimeString(tmdbLang(), { hour: uiLang() === 'fr' ? '2-digit' : 'numeric', minute: '2-digit' })}</div>
      {items.length > 0 && <h1 class="hh nm clamp two">{items[n % items.length].title}</h1>}
      <img src={wordmark} />
    </div>
  );
};

/** Écran de veille : après le délai réglé sans touche, jamais pendant une lecture. */
export function Saver() {
  useStore();
  const minutes = prefs().saver;
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!minutes) return;
    const timer = setInterval(() => {
      if (busy()) last = Date.now();
      else if (Date.now() - last > minutes * 60000) setOn(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [minutes]);
  useEffect(() => {
    if (!on) return;
    // La touche qui le ferme ne fait rien d'autre.
    const off = onKeys(() => {
      setOn(false);
      return true;
    });
    const click = () => setOn(false);
    window.addEventListener('mousemove', click);
    return () => {
      off();
      window.removeEventListener('mousemove', click);
    };
  }, [on]);
  return on ? <Show /> : null;
}
