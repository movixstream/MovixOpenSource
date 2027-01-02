import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/reglages.json';
import { first, read, write } from '../src/app/lib/followed';

/** Textes simples tels quels, objets en JSON : comme le site les range. */
const raw = (o: any): any => Object.keys(o).reduce((out: any, k) => ({ ...out, [k]: typeof o[k] === 'string' ? o[k] : JSON.stringify(o[k]) }), {});
const parsed = (o: any): any => Object.keys(o).reduce((out: any, k) => ({ ...out, [k]: o[k][0] === '{' ? JSON.parse(o[k]) : o[k] }), {});
for (const c of cases.read as any[]) test(`réglages lus : ${c.name}`, () => same(read(raw(c.account)), c.tv));
for (const c of cases.write as any[]) test(`réglages écrits : ${c.name}`, () => same(parsed(write(raw(c.account), c.change)), c.after));
for (const c of cases.first as any[]) test(`première synchro : ${c.name}`, () => same(parsed(first(raw(c.account), c.tv, c.pending)), c.after));
