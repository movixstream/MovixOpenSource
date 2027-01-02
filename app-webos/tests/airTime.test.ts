process.env.TZ = 'Europe/Brussels';
import './setup';
import strings from 'virtual:strings';
import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import { exactAirTime, needsAirTime, upcomingDay } from '../../src/utils/episodeDates';
import { localDay } from '../../src/utils/tvSeasons';
import { airing } from '../src/app/lib/i18n';
import * as store from '../src/app/lib/store';
import cases from '../../tests/fixtures/heure-de-sortie.json';

Object.assign(strings.fr, { airing_today: 'À venir · aujourd’hui à %s', airing_tomorrow: 'À venir · demain à %s', airing_at: 'À venir · %1$s à %2$s' });
Object.assign(strings.en, { airing_today: 'Upcoming · today at %s', airing_tomorrow: 'Upcoming · tomorrow at %s', airing_at: 'Upcoming · %1$s at %2$s' });
for (const c of cases) {
  test(`heure de sortie : ${c.name}`, () => {
    const now = Date.parse(c.now);
    const today = localDay(now);
    strictEqual(needsAirTime(c.airDate, today), c.needsTime);
    const instant = c.needsTime ? exactAirTime(c) : null;
    if (instant === null) return strictEqual(!!upcomingDay(c.airDate, today), !!c.fr);
    for (const lang of ['fr', 'en'] as const) {
      store.setJson('tv_prefs', { lang });
      // Selon sa version, le navigateur écrit une espace ordinaire ou insécable avant « PM ».
      strictEqual(airing(instant, now).replace(/\u202f/g, ' '), c[lang] || '');
    }
  });
}
