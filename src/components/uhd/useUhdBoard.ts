import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { fetchUhdBoard, type UhdBoard, type UhdQuality, type UhdUpcoming } from '@/services/uhdService';
import { estimateRates, liveSteps, type UhdRates, type UhdSteps } from './uhdProgress';

// Le Main API relit Vodix au plus une fois par minute : inutile d'aller plus vite.
const REFRESH_MS = 60_000;

const stepsOf = (item: UhdUpcoming): UhdSteps => ({
  download: item.download, transfer: item.transfer, encoding: item.encoding, eta: item.eta,
});

export interface UhdBoardState {
  /** Liste de la qualité demandée, ou null tant qu'elle n'est pas chargée. */
  board: UhdBoard | null;
  failed: boolean;
  reload: () => void;
  /** Avancement affiché d'un titre en route, une seconde après l'autre. */
  live: (item: UhdUpcoming) => UhdSteps;
  /** Vitesses vues pour un titre (pour le temps restant d'une copie ou d'un encodage). */
  rates: (item: UhdUpcoming) => UhdRates;
  /** Qualités que l'API sait rendre, d'après la dernière liste lue. */
  qualities: UhdQuality[];
  /** Charge à l'avance une autre qualité (survol du sélecteur). */
  prefetch: (quality: UhdQuality) => void;
}

const NO_RATES: UhdRates = { download: 0, transfer: 0, encoding: 0 };

/**
 * Tableau de la 4K ou de la 1080p, relu chaque minute tant que la page est à
 * l'écran. Chaque qualité garde sa liste : revenir à l'autre est immédiat.
 * Entre deux lectures, l'étape courante de chaque titre avance à la vitesse
 * vue (temps restant donné par le serveur, ou écart entre deux lectures).
 */
export function useUhdBoard(lang: 'fr' | 'en', quality: UhdQuality): UhdBoardState {
  const [boards, setBoards] = useState<Record<string, UhdBoard>>({});
  const [failed, setFailed] = useState(false);
  const [qualities, setQualities] = useState<UhdQuality[]>(['4k']);
  const [now, setNow] = useState(() => Date.now());
  // Clés « langue:qualité » ; pour un titre, « langue:qualité:type:tmdb ».
  const fetchedAt = useRef(new Map<string, number>());
  const history = useRef(new Map<string, { steps: UhdSteps; at: number }>());
  const rateMap = useRef(new Map<string, UhdRates>());
  const controllers = useRef(new Map<string, AbortController>());
  const listKey = `${lang}:${quality}`;
  const itemKey = useCallback((item: { kind: string; tmdb: number }) => `${listKey}:${item.kind}:${item.tmdb}`, [listKey]);

  const fetchBoard = useCallback(async (wanted: UhdQuality, background: boolean) => {
    const key = `${lang}:${wanted}`;
    controllers.current.get(key)?.abort();
    const current = new AbortController();
    controllers.current.set(key, current);
    try {
      const next = await fetchUhdBoard(lang, wanted, current.signal);
      const at = Date.now();
      const prefix = `${key}:`;
      const seen = new Map<string, { steps: UhdSteps; at: number }>();
      for (const item of next.upcoming) {
        const id = `${prefix}${item.kind}:${item.tmdb}`;
        const steps = stepsOf(item);
        rateMap.current.set(id, estimateRates(history.current.get(id) ?? null, { steps, at }));
        seen.set(id, { steps, at });
      }
      for (const id of [...history.current.keys()]) {
        if (id.startsWith(prefix)) history.current.delete(id);
      }
      seen.forEach((value, id) => history.current.set(id, value));
      fetchedAt.current.set(key, at);
      setBoards((previous) => ({ ...previous, [key]: next }));
      setQualities(next.qualities);
      if (!background) setFailed(false);
    } catch (error) {
      if (!axios.isCancel(error) && !background) setFailed(true);
    } finally {
      if (controllers.current.get(key) === current) controllers.current.delete(key);
    }
  }, [lang]);

  useEffect(() => {
    const running = controllers.current;
    setFailed(false);
    void fetchBoard(quality, false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchBoard(quality, false);
    }, REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      running.get(`${lang}:${quality}`)?.abort();
    };
  }, [fetchBoard, lang, quality]);

  // En quittant la page : plus rien en cours, préchargements compris.
  useEffect(() => {
    const running = controllers.current;
    return () => running.forEach((controller) => controller.abort());
  }, []);

  const board = boards[listKey] ?? null;

  // Une seconde de plus pour les barres, seulement s'il y a des titres en route.
  const moving = Boolean(board && board.upcoming.length > 0);
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [moving]);

  const live = useCallback((item: UhdUpcoming) => {
    const read = fetchedAt.current.get(listKey) ?? 0;
    const elapsed = read ? Math.max(0, (now - read) / 1000) : 0;
    return liveSteps(stepsOf(item), rateMap.current.get(itemKey(item)) ?? NO_RATES, elapsed);
  }, [now, listKey, itemKey]);

  const rates = useCallback((item: UhdUpcoming) => rateMap.current.get(itemKey(item)) ?? NO_RATES, [itemKey]);

  const reload = useCallback(() => {
    setFailed(false);
    void fetchBoard(quality, false);
  }, [fetchBoard, quality]);

  const prefetch = useCallback((wanted: UhdQuality) => {
    const key = `${lang}:${wanted}`;
    if (wanted === quality || boards[key] || controllers.current.has(key)) return;
    void fetchBoard(wanted, true);
  }, [boards, fetchBoard, lang, quality]);

  return { board, failed, reload, live, rates, qualities, prefetch };
}
