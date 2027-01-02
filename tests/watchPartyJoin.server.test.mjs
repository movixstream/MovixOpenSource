import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, post, skip, startServer } from './helpers/watchpartyServer.mjs';

// Les applis lisent 400 comme « Ce salon est complet. » : lui seul doit le renvoyer.
test('salon plein : 400 ; nom ou code oublié : 422', { skip }, async (t) => {
  const base = await startServer(t);
  const room = await post(base, 'create', { nickname: 'Hôte', media: FILM, maxParticipants: 2 });
  const guest = await post(base, 'join', { roomCode: room.roomCode, nickname: 'Invité' });
  await connect(t, base, room.roomId, room.hostToken, 'Hôte');
  await connect(t, base, room.roomId, guest.token, 'Invité');

  const status = async (body) => (await fetch(`${base}/api/watchparty/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).status;
  assert.equal(await status({ roomCode: room.roomCode, nickname: 'Léa' }), 400);
  assert.equal(await status({ roomCode: room.roomCode }), 422);
});
