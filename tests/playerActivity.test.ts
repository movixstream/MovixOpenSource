import assert from 'node:assert/strict';
import test from 'node:test';
import { followPlayback, isPlaybackMoving, subscribePlayback } from '../src/utils/playerActivity.ts';
import { createWrappedTracker } from '../src/utils/wrappedTrackerCore.ts';

class Video extends EventTarget {
    paused = true;
    ended = false;
    readyState = 0;
    say(name: string, state: Partial<Video> = {}) {
        Object.assign(this, state);
        this.dispatchEvent(new Event(name));
    }
}
const open = (video: Video | null, castPlaying?: boolean) => followPlayback(video as unknown as HTMLVideoElement | null, castPlaying);

test('lecteur Movix : pause et chargement ne comptent pas', async () => {
    let now = 0;
    const sent: number[] = [];
    const tracker = createWrappedTracker<string>({ now: () => now * 1000, collectionEnabled: () => true, send: async (_, seconds) => { sent.push(seconds); return true; } });
    const update = () => tracker.setActive(isPlaybackMoving());
    const unsubscribe = subscribePlayback(update);
    tracker.setTarget('film');
    const video = new Video();
    const close = open(video);
    now += 8; // chargement
    video.say('playing', { paused: false, readyState: 4 });
    now += 10;
    video.say('pause', { paused: true });
    video.say('timeupdate'); // saut pendant la pause
    now += 50;
    video.say('playing', { paused: false });
    now += 5;
    video.say('waiting', { readyState: 2 });
    now += 20;
    video.say('timeupdate', { readyState: 4 }); // reprise sans « playing »
    now += 7;
    video.say('ended', { ended: true });
    now += 30;
    await tracker.tick();
    assert.deepEqual(sent, [22]);
    close();
    unsubscribe();
});

test('lecteur intégré ou chaîne intégrée : rien n’est signalé, le temps compte comme avant', () => {
    const close = open(null);
    assert.equal(isPlaybackMoving(), true);
    close();
});

test('lecteur fermé ou remplacé : il ne bloque plus le comptage', () => {
    const closeFirst = open(new Video());
    assert.equal(isPlaybackMoving(), false);
    const next = new Video();
    next.paused = false;
    next.readyState = 4;
    const closeNext = open(next);
    assert.equal(isPlaybackMoving(), true);
    closeFirst();
    closeNext();
    assert.equal(isPlaybackMoving(), true);
});

test('diffusion sur un appareil : c’est son état qui compte, pas la balise locale', () => {
    const stopPaused = open(new Video(), false);
    assert.equal(isPlaybackMoving(), false);
    stopPaused();
    const stopPlaying = open(null, true);
    assert.equal(isPlaybackMoving(), true);
    stopPlaying();
});
