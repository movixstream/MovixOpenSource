import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatDay, upcomingDay } from '../src/utils/episodeDates.ts';

const cases = JSON.parse(readFileSync(new URL('./fixtures/episodes-a-venir.json', import.meta.url), 'utf8'));
for (const { name, today, airDate, fr, en } of cases) {
  test(`épisode à venir : ${name}`, () => {
    const day = upcomingDay(airDate, today);
    assert.equal(day && formatDay(day, 'fr-FR'), fr);
    assert.equal(day && formatDay(day, 'en-US'), en);
  });
}
