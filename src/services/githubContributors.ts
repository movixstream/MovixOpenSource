// Contributeurs du dépôt public, lus en direct sur GitHub : la liste et les
// nombres de commits se mettent à jour tout seuls. Gardés six heures dans le
// navigateur, car GitHub limite les appels par adresse IP.

export const REPO_URL = 'https://github.com/movixstream/MovixOpenSource';
export const CONTRIBUTORS_URL = `${REPO_URL}/graphs/contributors`;

const API_URL = 'https://api.github.com/repos/movixstream/MovixOpenSource/contributors?per_page=100';
const CACHE_KEY = 'movix_github_contributors';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface Contributor {
  login: string;
  commits: number;
  url: string;
  avatar: string;
}

/** Garde les vraies personnes, de la plus active à la moins active. */
export function parseContributors(data: unknown): Contributor[] {
  if (!Array.isArray(data)) return [];
  return data
    .filter((entry) => entry?.type === 'User' && typeof entry.login === 'string' && entry.contributions > 0)
    .map((entry) => ({
      login: entry.login,
      commits: entry.contributions,
      url: `https://github.com/${encodeURIComponent(entry.login)}`,
      avatar: `https://avatars.githubusercontent.com/u/${Number(entry.id)}?s=96&v=4`,
    }))
    .sort((a, b) => b.commits - a.commits);
}

function readCache(): { at: number; list: Contributor[] } | null {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return Array.isArray(cached?.list) && cached.list.length > 0 ? cached : null;
  } catch {
    return null;
  }
}

/** La liste, ou celle gardée si GitHub ne répond pas ; vide si on n'a rien. */
export async function fetchContributors(signal?: AbortSignal): Promise<Contributor[]> {
  const cached = readCache();
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.list;
  try {
    // `fetch` et pas axios : un refus de GitHub n'est pas une panne de Movix.
    const response = await fetch(API_URL, { signal, headers: { Accept: 'application/vnd.github+json' } });
    const list = response.ok ? parseContributors(await response.json()) : [];
    if (list.length === 0) return cached?.list ?? [];
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), list }));
    } catch {
      // Stockage plein ou bloqué : la liste s'affiche quand même.
    }
    return list;
  } catch {
    return cached?.list ?? [];
  }
}
