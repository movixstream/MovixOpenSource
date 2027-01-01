import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

type Service = typeof import('../src/services/alertService.ts').AlertService;

function loadService(): Service {
  const source = readFileSync(new URL('../src/services/alertService.ts', import.meta.url), 'utf8')
    .replaceAll('import.meta.env', '({} as any)');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {} as { AlertService: Service };
  new Function('exports', 'require', js)(exports, () => ({ __esModule: true, default: { t: (key: string) => key } }));
  return exports.AlertService;
}

const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
} });
const service = loadService();
const inHours = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();

test('plusieurs alertes : la première sortie passe devant', () => {
  stored.clear();
  service.addAlert('1', 'Zèbre', 1, 2, undefined, inHours(60), 7);
  service.addAlert('9', 'Abeille', 1, 1, undefined, inHours(12), 7);
  assert.deepEqual(service.checkAlertsToTrigger().alertsToShow.map((a) => a.showName), ['Abeille', 'Zèbre']);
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
