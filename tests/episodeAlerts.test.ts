import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as releaseAlerts from '../src/utils/releaseAlerts.ts';

type Module = typeof import('../src/services/alertService.ts');

function loadModule(): Module {
  const source = readFileSync(new URL('../src/services/alertService.ts', import.meta.url), 'utf8')
    .replaceAll('import.meta.env', '({} as any)');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {} as Module;
  new Function('exports', 'require', js)(exports, () => ({
    __esModule: true, default: { t: (key: string) => key }, MAIN_API: 'https://api.test', encodeId: String, ...releaseAlerts,
  }));
  return exports;
}

const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
} });
const { AlertService: service } = loadModule();
const { withReleaseDate } = releaseAlerts;
const inHours = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();

test('plusieurs alertes : la première sortie passe devant', () => {
  stored.clear();
  service.addAlert('1', 'Zèbre', 1, 2, undefined, inHours(60), 7);
  service.addAlert('9', 'Abeille', 1, 1, undefined, inHours(12), 7);
  assert.deepEqual(service.checkAlertsToTrigger().alertsToShow.map((a) => a.title), ['Abeille', 'Zèbre']);
});

test('une alerte montrée attend 12 h avant de revenir', () => {
  stored.clear();
  service.addAlert('1', 'Zèbre', 1, 2, undefined, inHours(60), 7);
  service.markAsNotified('1_s1_e2');
  assert.equal(service.checkAlertsToTrigger().alertsToShow.length, 0);
  const all = service.getAllAlerts();
  all['1_s1_e2'].lastNotified = inHours(-13);
  service.saveAlerts(all);
  assert.equal(service.checkAlertsToTrigger().alertsToShow.length, 1);
});

test('les jours se comptent au calendrier, pas en tranches de 24 h', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 5, 0, 10) });
  const days = (airDate: string) => {
    stored.clear();
    service.addAlert('1', 'Zèbre', 1, 2, undefined, airDate, 7);
    return service.checkAlertsToTrigger().alertsToShow[0]?.daysUntilAir;
  };
  assert.equal(days('2027-01-05'), 0);
  assert.equal(days('2027-01-06'), 1);
  assert.equal(days('2027-01-04'), undefined);
  t.mock.timers.setTime(new Date(2027, 0, 5, 23, 50).getTime());
  assert.equal(days('2027-01-05'), 0);
  assert.equal(days('2027-01-06'), 1);
});

const cases = JSON.parse(readFileSync(new URL('./fixtures/alertes-films.json', import.meta.url), 'utf8'));

const series = JSON.parse(readFileSync(new URL('./fixtures/alertes-series.json', import.meta.url), 'utf8'));

for (const { nom, alert, server, after } of [...cases.dates, ...series.dates]) {
  test(`date relue : ${nom}`, () => {
    const next = withReleaseDate(alert, server);
    const { season, episode } = after;
    if (season !== undefined) assert.deepEqual([next.season, next.episode], [season, episode]);
    assert.deepEqual({ ...('season' in after ? { season, episode } : {}), airDate: next.airDate, dismissed: next.dismissed, lastNotified: next.lastNotified ?? null }, after);
  });
}

test('film : sans date, l’alerte attend ; la date arrivée, elle sonne et mène à la fiche', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 5, 12) });
  stored.clear();
  service.addMovieAlert(693134, 'Dune', 'home', null, 7);
  service.addAlert('1', 'Zèbre', 1, 2, undefined, '2027-01-04', 7);
  assert.deepEqual(service.checkAlertsToTrigger(), { alertsToShow: [], alertsToRemove: ['1_s1_e2'] });

  const fetched: string[] = [];
  const answer = t.mock.method(globalThis, 'fetch', async (url: string) => {
    fetched.push(decodeURIComponent(url));
    return { ok: false };
  });
  assert.equal(await service.refreshReleaseDates(), false);
  answer.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ dates: { 'movie:693134': { cinema: '2026-12-01', home: '2027-01-06' }, 'tv:1:1:2': '2027-02-01' } }) }) as never);
  assert.equal(await service.refreshReleaseDates(), true);
  assert.deepEqual(fetched, ['https://api.test/api/releases?items=tv:1:1:2,movie:693134']);

  const { alertsToShow, alertsToRemove } = service.checkAlertsToTrigger();
  assert.deepEqual(alertsToRemove, []);
  assert.deepEqual(alertsToShow.map(({ id, path, daysUntilAir, message }) => [id, path, daysUntilAir, message]), [['movie_693134', '/movie/693134', 1, 'alerts.notification.homeTomorrow']]);
  service.dismissAlert('movie_693134');
  assert.equal(service.checkAlertsToTrigger().alertsToShow.length, 0);
  assert.equal(service.removeAlert('movie_693134'), true);
  assert.equal(service.listAlerts().length, 1);
});

for (const { nom, now, alerts, due, kept } of series.rappels.filter((c: { fresh: boolean }) => c.fresh)) {
  test(`rappels : ${nom}`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(now) });
    stored.clear();
    const pick = (show: boolean) => JSON.stringify(Object.fromEntries(Object.entries(alerts).filter(([id]) => id.startsWith('show_') === show)));
    stored.set('episodeReleaseAlerts', pick(false));
    stored.set('showReleaseAlerts', pick(true));
    const { alertsToShow, alertsToRemove } = service.checkAlertsToTrigger();
    assert.deepEqual(alertsToShow.map((a) => a.id), due);
    assert.deepEqual(Object.keys(alerts).filter((id) => !alertsToRemove.includes(id)).sort(), [...kept].sort());
  });
}

test('série : posée sans date, prévenue quand un épisode est annoncé, puis retirée', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 5, 12) });
  stored.clear();
  service.addShowAlert(7, 'Série', null, 1);
  assert.deepEqual(service.checkAlertsToTrigger(), { alertsToShow: [], alertsToRemove: [] });
  service.addShowAlert(7, 'Série', { season: 2, episode: 1, airDate: '2027-01-06' }, 1);
  assert.equal(service.listAlerts().length, 1);
  assert.deepEqual(service.checkAlertsToTrigger().alertsToShow.map((a) => [a.path, a.title, a.message]), [['/tv/7', 'Série', 'alerts.notification.airsTomorrow']]);
  service.dismissAlert('show_7');
  assert.equal(service.checkAlertsToTrigger().alertsToShow.length, 0);
  assert.equal(service.removeAlert('show_7'), true);
  assert.equal(service.listAlerts().length, 0);
});
