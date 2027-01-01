import { MediaType } from '../../shared/types';
import * as store from './store';

/** Classification d'âge et filtre enfant (ports de `AgeRules.kt`, `ContentAges.kt` et `KidCatalog.kt`). */
const ALL_AGES = 'TP|TP+|G|PG|TV-Y|TV-G|TV-PG|U|0|T|ALL|L|AA|A|ATP'.split('|');
const AGES: { [age: number]: string } = {
  6: '6|6+', 7: '7|TV-Y7', 10: '10', 12: '12|12A|PG12|IIB', 13: 'PG-13|R13|R-13|+13', 14: '14|14A|14+|TV-14', 15: '15|MA 15+|M|R15+|K15|B|B-15',
  16: '16|+16|NC16|K-16|N-16|16+', 17: 'R|TV-MA|NC-17', 18: '18|18+|18A|R18+|M18|III|R-18|18SG|N-18|C|D', 19: '19', 21: '21+',
};
export function certificationAge(raw: any): number | null {
  const c = String(raw || '').trim().toUpperCase();
  if (!c) return null;
  if (ALL_AGES.indexOf(c) >= 0) return 0;
  const age = Object.keys(AGES).filter((a) => AGES[Number(a)].split('|').indexOf(c) >= 0)[0];
  return age ? Number(age) : null;
}
const ordered = (list: any[], first: string[]) =>
  first.reduce((all: any[], c) => all.concat(list.filter((x) => x.iso_3166_1 === c)), []).concat(list.filter((x) => first.indexOf(x.iso_3166_1) < 0));

/** Âge conseillé d'un titre d'après sa fiche TMDB, France d'abord ; `null` si inconnu. */
export function ageOf(type: MediaType, d: any): number | null {
  if (d.adult) return 18;
  if (type === 'movie') {
    for (const c of ordered((d.release_dates && d.release_dates.results) || [], ['FR', 'US', 'GB', 'CA'])) {
      const rated = (c.release_dates || []).filter((x: any) => (x.certification || '').trim());
      const pick = rated.filter((x: any) => x.type === 3 || x.type === 2)[0] || rated[0];
      const age = pick ? certificationAge(pick.certification) : null;
      if (age !== null) return age;
    }
    return null;
  }
  for (const c of ordered((d.content_ratings && d.content_ratings.results) || [], ['FR', 'US', 'GB', 'CA', 'JP'])) {
    const age = certificationAge(c.rating);
    if (age !== null) return age;
  }
  return null;
}
export function allows(limit: number, age: number | null): boolean {
  if (limit <= 0) return true;
  return age === null ? limit >= 18 : age <= limit;
}

/** Limite en vigueur : celle du profil relié, sinon le mode enfant de la télé. `0` : aucune. */
export function limit(): number {
  const account = store.json<any>('tv_account', null);
  return account ? Number(account.age) || 0 : store.prefs().kids;
}

const KEY = 'tv_ages';
const DAY = 86400000;
let ages: { [key: string]: [number | null, number] } | null = null;
let saving: any = null;
function cache() {
  if (!ages) ages = store.json(KEY, {});
  return ages!;
}
export function learn(type: MediaType, id: number, age: number | null): void {
  cache()[`${type}:${id}`] = [age, Date.now()];
  if (saving) return;
  saving = setTimeout(() => {
    saving = null;
    const recent = Object.keys(cache()).sort((a, b) => cache()[b][1] - cache()[a][1]).slice(0, 3000);
    ages = recent.reduce((o: any, k) => ((o[k] = cache()[k]), o), {});
    localStorage.setItem(`mx:${KEY}`, JSON.stringify(ages));
  }, 3000);
}
export function known(type: MediaType, id: number): number | null | undefined {
  const e = cache()[`${type}:${id}`];
  return e && Date.now() - e[1] < (e[0] === null ? DAY : 30 * DAY) ? e[0] : undefined;
}

export { kidQueries } from '../../../../src/utils/kidCatalog';
