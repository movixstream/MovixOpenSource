import './setup';
import { deepStrictEqual as same, ok } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/watchparty-tv.json';
import policy from '../../tests/fixtures/watchpartySyncPolicy.json';
import { isTimelineJump } from '../../src/utils/watchpartySync';
import * as rules from '../src/app/lib/partyRules';
import { readPacket, writeEvent } from '../src/app/lib/partySocket';

const close = (a: number, b: number, name: string) => ok(Math.abs(a - b) < 1e-9, `${name} : ${a} au lieu de ${b}`);
const room = (roomRate = 1) => ({ isPlaying: true, position: 0, updatedAt: 0, updatedBy: null, playbackRate: roomRate });

for (const c of cases.code) test(c.name, () => same(rules.codeIn(c.typed), c.code));
for (const c of cases.read) test(c.name, () => same(readPacket(c.text), c.packet));
for (const c of cases.write) test(c.name, () => same(writeEvent(c.event, c.payload, c.answer), c.text));
for (const c of cases.title) test(c.name, () => same(rules.requestOf(c.media), c.request));
for (const c of cases.gesture) test(c.name, () => same(rules.gesture(c.seen, { at: c.now, position: c.position, playing: c.playing, rate: c.rate }), c.gesture));
for (const c of cases.roomJump) test(c.name, () => same(isTimelineJump(c.before as any, c.after as any), c.jump));
for (const c of cases.gap) test(c.name, () => same(rules.gapText(c.seconds), c.text));
for (const c of cases.length) test(c.name, () => same(rules.gapText(c.seconds), c.text));
for (const c of cases.plain) test(c.name, () => same(rules.plain(c.text), c.plain));
for (const c of cases.left) test(c.name, () => same(rules.secondsLeft(c.end, c.now), c.seconds));
for (const c of cases.move)
  test(c.name, () => {
    const f = new rules.Follower();
    f.setMode(c.mode as any);
    const m = f.move(room(c.roomRate), 0, -c.drift, true)!;
    same(m.action, c.action);
    close(m.rate, c.rate, c.name);
  });
for (const c of policy.clock)
  test(c.name, () => {
    const f = new rules.Follower();
    c.samples.forEach(({ offsetMs, rttMs }: any) => f.addProbe(1000, 1000 + rttMs, 1000 + offsetMs + rttMs / 2));
    same(f.offset, c.offsetMs);
    same(f.trip, c.typicalRttMs);
  });
