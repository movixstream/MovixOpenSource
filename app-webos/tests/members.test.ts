import './setup';
import { wrappedTopPercent } from '../../src/utils/wrappedRank';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/annee-demandes.json';
import taps from '../../tests/fixtures/votes.json';
import * as members from '../src/app/lib/members';

const checks: { [rule: string]: (c: any) => void } = {
  defaultYear: (c) => same(members.defaultYear(new Date(c.now)), c.year),
  amount: (c) => same(members.amount(c.minutes).map((p) => p.join(' ')), c.parts),
  axis: (c) => same(members.axis(c.minutes), c.ticks),
  review: (c) => same(members.toReview(c.answer), { review: c.review, percent: c.percent, needs: c.needs }),
  refusal: (c) => same(members.refusal(members.toRequests({ requests: [c.request] }).items[0]), c.reason),
  requests: (c) => same(members.toRequests(c.answer), { items: c.items, more: c.more }),
};
for (const rule of Object.keys(checks)) for (const c of (cases as any)[rule]) test(c.name, () => checks[rule](c));
for (const c of cases.topPercent) test(c.name, () => same(wrappedTopPercent(c.percentile), c.top));
for (const c of taps.tap) test(c.name, () => same(members.tapVote(c.from as members.Votes, c.vote as members.Vote), c.to));
