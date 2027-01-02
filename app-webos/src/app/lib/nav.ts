import { keepFocus } from './focus';
import { changed, prefs } from './store';

/** Pile d'écrans ; ceux du dessous restent en place, avec leur défilement. */
export interface Route {
  name: string;
  key: number;
  props: any;
}
/** Menu de gauche ; Réglages, toujours en dernier, ne se cache pas. */
export const MENU: Array<[string, string]> = [['search', 'search'], ['home', 'home'], ['movies', 'film'], ['series', 'tv'], ['anime', 'spark'], ['explore', 'compass'], ['live', 'live'], ['party', 'people'], ['watchlist', 'plus'], ['settings', 'gear']];
export function railHidden(): string[] {
  const hidden = prefs().railHidden.filter((n) => n !== 'settings' && MENU.some((m) => m[0] === n));
  return hidden.length >= MENU.length - 1 ? [] : hidden;
}

/** Première page du menu à l'écran, l'accueil s'il n'est pas caché ; [without] : pages que ce profil n'a pas. */
export function first(without: string[] = []): string {
  const hidden = railHidden().concat(without);
  return MENU.map((m) => m[0]).filter((m) => m !== 'search' && hidden.indexOf(m) < 0).concat('search')[0];
}

let seq = 0;
let stack: Route[] = [];
export const routes = () => stack;
export const top = (): Route | undefined => stack[stack.length - 1];

const update = () => {
  changed();
  setTimeout(keepFocus, 0);
};
export function open(name: string, props: any = {}): void {
  stack = stack.concat({ name, props, key: ++seq });
  update();
}
/** Page du menu : la pile repart de zéro. */
export function root(name: string): void {
  if (stack.length === 1 && stack[0].name === name) return;
  // Seule la page du menu change : les écrans du dessus se ferment.
  stack = [{ name, props: {}, key: ++seq }];
  update();
}
export function close(): boolean {
  if (stack.length < 2) return false;
  stack = stack.slice(0, -1);
  update();
  return true;
}
/** Ferme cette page et celles ouvertes au-dessus ; la page du menu reste. */
export function leave(key: number): void {
  const at = stack.findIndex((r) => r.key === key);
  if (at < 1) return;
  stack = stack.slice(0, at);
  update();
}
/** Repart d'un état neuf sous l'écran du dessus (autre profil : aucune carte de l'ancien ne reste). */
export function refresh(): void {
  stack = stack.map((r) => ({ ...r, key: ++seq }));
  update();
}
