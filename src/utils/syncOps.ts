/* eslint-disable @typescript-eslint/no-explicit-any */
// Ce qui part au serveur quand une valeur synchronisée change. Module commun au
// site et à l'appli LG (`app-webos`) : sans import ni DOM, et sans méthode
// absente de Chromium 68 (`flatMap`, `Object.fromEntries`, `Array.at`…).

export interface ObjectDelta { set: Record<string, any>; remove: string[] }
export interface SyncOp {
  op: 'set' | 'remove' | 'arrayAdd' | 'arrayRemove' | 'objPatch';
  key: string;
  value?: any;
  delta?: ObjectDelta;
}

/** Même règle que le serveur (`getArrayItemIdentity` de routes/sync.js). */
export const getArrayItemIdentity = (item: any): string | null => {
  if (!item || typeof item !== 'object') {
    return null;
  }

  if (typeof item.shareCode === 'string' && item.shareCode) {
    return `shareCode:${item.shareCode}`;
  }

  if (typeof item.key === 'string' && item.key) {
    return `key:${item.key}`;
  }

  const parts: string[] = [];

  if ((typeof item.type === 'string' || typeof item.type === 'number') && item.type !== '') {
    parts.push(`type:${String(item.type)}`);
  }

  if ((typeof item.id === 'string' || typeof item.id === 'number') && item.id !== '') {
    parts.push(`id:${String(item.id)}`);
  }

  if (item.episodeInfo && typeof item.episodeInfo === 'object') {
    const { season, episode } = item.episodeInfo;
    if (typeof season === 'string' || typeof season === 'number') {
      parts.push(`season:${String(season)}`);
    }
    if (typeof episode === 'string' || typeof episode === 'number') {
      parts.push(`episode:${String(episode)}`);
    }
  }

  return parts.length ? parts.join('|') : null;
};

const computeArrayDiffOps = (key: string, oldStr: string | null, newStr: string): SyncOp[] | null => {
  let oldArr: any[] = [];
  let newArr: any[] = [];
  try { oldArr = oldStr ? JSON.parse(oldStr) : []; } catch { }
  try { newArr = newStr ? JSON.parse(newStr) : []; } catch { }
  // Only handle true top-level arrays; for objects or non-arrays, let object patch handle
  if (!Array.isArray(oldArr) || !Array.isArray(newArr)) return null;

  const oldMapById = new Map<string, any>();
  oldArr.forEach((it: any) => {
    const identity = getArrayItemIdentity(it);
    if (identity) {
      oldMapById.set(identity, it);
    }
  });

  const ops: SyncOp[] = [];

  // Additions and updates
  newArr.forEach((it: any) => {
    const identity = getArrayItemIdentity(it);
    if (identity && oldMapById.has(identity)) {
      const prev = oldMapById.get(identity);
      if (JSON.stringify(prev) !== JSON.stringify(it)) {
        // Model as remove then add for updated item
        ops.push({ op: 'arrayRemove', key, value: prev });
        ops.push({ op: 'arrayAdd', key, value: it });
      }
    } else if (identity) {
      ops.push({ op: 'arrayAdd', key, value: it });
    } else {
      // Primitive arrays or objects without id - fallback to full set
      ops.length = 0;
      ops.push({ op: 'set', key, value: newStr });
    }
  });

  // Removals
  const newIds = new Set(
    newArr
      .map((item: any) => getArrayItemIdentity(item))
      .filter((identity): identity is string => Boolean(identity))
  );
  oldArr.forEach((it: any) => {
    const identity = getArrayItemIdentity(it);
    if (identity && !newIds.has(identity)) {
      ops.push({ op: 'arrayRemove', key, value: it });
    }
  });

  return ops.length ? ops : [{ op: 'set', key, value: newStr }];
};

export const computeObjectPatch = (oldStr: string | null, newStr: string): ObjectDelta | null => {
  let oldObj: any = {};
  let newObj: any = {};
  try { oldObj = oldStr ? JSON.parse(oldStr) : {}; } catch { }
  try { newObj = newStr ? JSON.parse(newStr) : {}; } catch { }
  if (typeof oldObj !== 'object' || typeof newObj !== 'object') return null;
  const set: ObjectDelta['set'] = {};
  const remove: string[] = [];
  const oldKeys = new Set(Object.keys(oldObj));
  const newKeys = new Set(Object.keys(newObj));

  // Generic nested array diff for any array valued field with identifiable ids
  for (const k of newKeys) {
    const oldVal = oldObj[k];
    const newVal = newObj[k];
    if (Array.isArray(newVal)) {
      const oldArr = Array.isArray(oldVal) ? oldVal : [];
      const newArr = newVal;

      // Build id maps
      const oldById = new Map<any, any>();
      oldArr.forEach((it: any) => {
        const identity = getArrayItemIdentity(it);
        if (identity) {
          oldById.set(identity, it);
        }
      });
      const newById = new Map<any, any>();
      newArr.forEach((it: any) => {
        const identity = getArrayItemIdentity(it);
        if (identity) {
          newById.set(identity, it);
        }
      });

      // If items don't have ids, fallback to full set
      const canId = newArr.every((it: any) => !it || Boolean(getArrayItemIdentity(it)));
      if (!canId) {
        if (JSON.stringify(oldArr) !== JSON.stringify(newArr)) set[k] = newArr;
        continue;
      }

      const add: any[] = [];
      const update: any[] = [];
      const removeIds: Array<string | number> = [];

      newArr.forEach((it: any) => {
        const id = getArrayItemIdentity(it);
        if (!id) return;
        const prev = oldById.get(id);
        if (!prev) add.push(it);
        else if (JSON.stringify(prev) !== JSON.stringify(it)) update.push(it);
      });
      oldArr.forEach((it: any) => {
        const id = getArrayItemIdentity(it);
        if (!id) return;
        if (!newById.has(id)) removeIds.push(id);
      });

      if (add.length || update.length || removeIds.length) {
        set[k] = { __arrayPatch: { add, update, removeIds } };
      }
    }
  }
  // Changed or added (fallback generic for non-array fields)
  for (const k of newKeys) {
    if (Array.isArray(newObj[k])) continue; // handled above
    if (!oldKeys.has(k) || JSON.stringify(oldObj[k]) !== JSON.stringify(newObj[k])) {
      set[k] = newObj[k];
    }
  }
  // Removed
  for (const k of oldKeys) {
    if (!newKeys.has(k)) remove.push(k);
  }
  if (Object.keys(set).length || remove.length) return { set, remove };
  return null;
};

/** Changements par `objPatch` acceptés par le serveur (SYNC_LIMITS.maxDeltaProperties). */
const MAX_DELTA_PROPERTIES = 200;

/** Découpe un `objPatch` trop gros (longue série cochée d'un coup), que le serveur refuserait. */
export function splitObjectDelta(delta: ObjectDelta): ObjectDelta[] {
  const parts: ObjectDelta[] = [];
  let count = 0;
  const part = () => {
    if (count++ % MAX_DELTA_PROPERTIES === 0) parts.push({ set: {}, remove: [] });
    return parts[parts.length - 1];
  };
  for (const name of Object.keys(delta.set)) part().set[name] = delta.set[name];
  for (const name of delta.remove) part().remove.push(name);
  return parts;
}

/**
 * Refus définitif de `POST /api/sync` : le même envoi serait toujours refusé, il est abandonné.
 * Gardés pour plus tard : 401 (session à renouveler), 408, 429, 5xx et pas de réponse.
 */
export const isRefused = (status: number | null | undefined): boolean =>
  !!status && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;

/** Opérations de `POST /api/sync` pour passer de `oldStr` à `newStr` : seulement ce qui a changé. */
export function computeSyncOps(key: string, oldStr: string | null, newStr: string): SyncOp[] {
  const arrayOps = computeArrayDiffOps(key, oldStr, newStr);
  if (arrayOps && arrayOps.length) return arrayOps;
  const delta = computeObjectPatch(oldStr, newStr);
  if (delta) return splitObjectDelta(delta).map((part) => ({ op: 'objPatch', key, delta: part }));
  return [{ op: 'set', key, value: newStr }];
}
