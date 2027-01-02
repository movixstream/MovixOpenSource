'use strict';

/** Redis en mémoire, avec une horloge réglée par le test (`clock`, en ms). */
function createFakeRedis() {
  const store = new Map();
  const live = (key) => {
    const item = store.get(key);
    if (item && item.expiresAt <= fake.clock) store.delete(key);
    return store.get(key);
  };
  const answer = async (value) => {
    if (fake.failing) throw new Error('Connection is closed.');
    return value();
  };
  const fake = {
    clock: 0,
    failing: false,
    reset() { store.clear(); fake.clock = 0; fake.failing = false; },
    exists: (key) => answer(() => (live(key) ? 1 : 0)),
    incr: (key) => answer(() => {
      const item = live(key) || { value: 0, expiresAt: Infinity };
      store.set(key, { ...item, value: Number(item.value) + 1 });
      return store.get(key).value;
    }),
    expire: (key, seconds) => answer(() => {
      if (!live(key)) return 0;
      store.get(key).expiresAt = fake.clock + seconds * 1000;
      return 1;
    }),
    set: (key, value, ...options) => answer(() => {
      if (options.includes('NX') && live(key)) return null;
      const ttl = options.includes('EX') ? options[options.indexOf('EX') + 1] * 1000 : Infinity;
      store.set(key, { value, expiresAt: fake.clock + ttl });
      return 'OK';
    }),
    del: (...keys) => answer(() => keys.filter((key) => store.delete(key)).length),
  };
  return fake;
}

module.exports = { createFakeRedis };
