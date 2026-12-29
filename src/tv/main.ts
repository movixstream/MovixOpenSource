/**
 * Application TV webOS légère (tv.html) — socle.
 *
 * Accueil, catalogues Films/Séries, fiche, recherche, compte (connexion tvLink
 * par QR + choix du profil) et réglages. Volontairement sans framework ni
 * animations : DOM minimal, images TMDB en petite taille, navigation D-pad
 * maison. Le lecteur vidéo sera branché à l'étape suivante.
 */
import './tv.css';
import {
  clearSessionStorage,
  deleteCurrentSession,
  fetchDirectMp4Links,
  fetchProfiles,
  fetchResolvedEmbedSources,
  getDetails,
  getPopular,
  getSeason,
  getStoredToken,
  getTrending,
  getVipKey,
  mediaPlaybackUrl,
  resolveSwiftFlux,
  searchTmdb,
  tmdbImage,
  verifyVipKey,
  type MediaType,
  type Profile,
  type ResolvedSource,
  type TmdbItem,
} from './api';
import { focusFirst, initSpatialNav } from './spatial';
import { pollTvLink, startTvLink, type TvLinkStart } from '../services/tvLinkService';
import { persistTvLinkedSession } from '../utils/accountAuth';

type QrCodeModule = {
  default: {
    toDataURL: (
      text: string,
      options: {
        width: number;
        margin: number;
        errorCorrectionLevel?: string;
        color: { dark: string; light: string };
      },
    ) => Promise<string>;
  };
};

interface StoredProfile {
  id?: string;
  username?: string;
  avatar?: string;
}

let view: HTMLElement | null = null;
let renderSeq = 0;
let cleanupFns: Array<() => void> = [];
const navStack: string[] = [];

interface FocusMemory {
  id: string | null;
  href: string | null;
  occurrence: number;
  scrollY: number;
}
const focusMemory: Record<string, FocusMemory> = {};
let pendingRestorePath: string | null = null;

function rememberFocus(): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return;
  const memory: FocusMemory = { id: active.id || null, href: null, occurrence: 0, scrollY: window.scrollY };
  if (!memory.id) {
    const href = active.getAttribute('data-href');
    if (href) {
      memory.href = href;
      const same = document.querySelectorAll<HTMLElement>('[data-href]');
      let count = 0;
      for (let i = 0; i < same.length; i++) {
        if (same[i] === active) {
          memory.occurrence = count;
          break;
        }
        if (same[i].getAttribute('data-href') === href) count += 1;
      }
    }
  }
  focusMemory[getPath()] = memory;
}

function restoreFocus(path: string): boolean {
  const memory = focusMemory[path];
  if (!memory) return false;
  let target: HTMLElement | null = null;
  if (memory.id) {
    target = document.getElementById(memory.id);
  } else if (memory.href) {
    const same = document.querySelectorAll<HTMLElement>('[data-href]');
    let count = 0;
    for (let i = 0; i < same.length; i++) {
      if (same[i].getAttribute('data-href') === memory.href) {
        if (count === memory.occurrence) {
          target = same[i];
          break;
        }
        count += 1;
      }
    }
  }
  if (!target) return false;
  target.focus({ preventScroll: true });
  window.scrollTo(0, memory.scrollY);
  return true;
}

const ESC_MAP: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch] || ch);
}

function getPath(): string {
  const hash = window.location.hash.replace(/^#/, '');
  return hash || '/';
}

function navigate(path: string): void {
  if (path === getPath()) {
    render();
    return;
  }
  rememberFocus();
  pendingRestorePath = null;
  navStack.push(getPath());
  window.location.hash = '#' + path;
}

function goBack(): void {
  if (navStack.length > 0) {
    const previous = navStack.pop() as string;
    pendingRestorePath = previous;
    window.location.hash = '#' + previous;
    return;
  }
  if (getPath() !== '/') {
    navigate('/');
    return;
  }
  if (view) focusFirst(view);
}

function cleanup(): void {
  cleanupFns.forEach((fn) => {
    try { fn(); } catch { /* ignore */ }
  });
  cleanupFns = [];
}

function itemMediaType(item: TmdbItem, fallback?: MediaType): MediaType {
  if (item.media_type === 'tv') return 'tv';
  if (item.media_type === 'movie') return 'movie';
  return fallback || (item.name ? 'tv' : 'movie');
}

function itemTitle(item: TmdbItem): string {
  return item.title || item.name || '';
}

function itemYear(item: TmdbItem): string {
  const date = item.release_date || item.first_air_date || '';
  return date ? date.slice(0, 4) : '';
}

function getStoredProfile(): StoredProfile | null {
  try {
    const raw = localStorage.getItem('auth');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { userProfile?: StoredProfile };
    return parsed.userProfile || null;
  } catch {
    return null;
  }
}

function cardHtml(item: TmdbItem, mediaType: MediaType, autofocus = false): string {
  const poster = tmdbImage(item.poster_path, 'w342');
  const title = itemTitle(item);
  const meta = [itemYear(item), item.vote_average ? '★ ' + item.vote_average.toFixed(1) : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="tv-card" data-href="/title/${mediaType}/${item.id}"${autofocus ? ' data-autofocus' : ''}>`
    + `<span class="tv-poster">${poster ? `<img src="${esc(poster)}" alt="" width="168" height="252">` : `<span class="tv-poster-empty">${esc(title.slice(0, 1))}</span>`}</span>`
    + `<span class="tv-card-title">${esc(title)}</span>`
    + `<span class="tv-card-meta">${esc(meta)}</span>`
    + `</button>`;
}

function rowHtml(title: string, items: TmdbItem[], fallbackType?: MediaType): string {
  if (!items.length) return '';
  const cards = items.map((item) => cardHtml(item, itemMediaType(item, fallbackType))).join('');
  return `<section class="tv-row"><h2 class="tv-row-title">${esc(title)}</h2><div class="tv-row-scroller" data-row>${cards}</div></section>`;
}

interface ResumeEntry {
  href: string;
  title: string;
  poster: string | null;
  progress: number;
  meta: string;
  updatedAt: number;
}

function resumeEntries(): ResumeEntry[] {
  const out: ResumeEntry[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key.indexOf('tvapp_progress_') !== 0) continue;
      const match = key.match(/^tvapp_progress_(movie|tv)_(\d+)(?:_(\d+)_(\d+))?$/);
      if (!match) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const t = typeof parsed.t === 'number' && isFinite(parsed.t) ? parsed.t : 0;
      const d = typeof parsed.d === 'number' && isFinite(parsed.d) ? parsed.d : 0;
      if (t < 10 || (d > 0 && t > d - 20)) continue;
      const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : '';
      if (!title) continue;
      const poster = typeof parsed.poster === 'string' ? parsed.poster : null;
      const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
      const mediaType = match[1] as MediaType;
      const id = match[2];
      const season = match[3] || '';
      const episode = match[4] || '';
      const href = mediaType === 'tv' ? `/watch/tv/${id}/${season}/${episode}` : `/watch/movie/${id}`;
      const code = mediaType === 'tv' && season && episode
        ? `S${season.length < 2 ? '0' : ''}${season}E${episode.length < 2 ? '0' : ''}${episode} · `
        : '';
      const remaining = d > 0 ? Math.max(0, Math.round((d - t) / 60)) : 0;
      out.push({
        href,
        title,
        poster,
        progress: d > 0 ? Math.min(100, Math.round((t / d) * 100)) : 0,
        meta: code + (remaining > 0 ? remaining + ' min restantes' : 'Reprendre'),
        updatedAt,
      });
    }
  } catch {
    // Stockage indisponible : pas de rangée Reprendre.
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out.slice(0, 10);
}

function resumeRowHtml(): string {
  const entries = resumeEntries();
  if (!entries.length) return '';
  const cards = entries.map((entry) => {
    const poster = entry.poster ? tmdbImage(entry.poster, 'w342') : '';
    return `<button type="button" class="tv-card" data-href="${esc(entry.href)}">`
      + `<span class="tv-poster">${poster ? `<img src="${esc(poster)}" alt="" width="168" height="252">` : `<span class="tv-poster-empty">${esc(entry.title.slice(0, 1))}</span>`}`
      + `<span class="tv-card-progress"><span class="tv-card-progress-fill" style="width:${entry.progress}%"></span></span></span>`
      + `<span class="tv-card-title">${esc(entry.title)}</span>`
      + `<span class="tv-card-meta">${esc(entry.meta)}</span>`
      + `</button>`;
  }).join('');
  return `<section class="tv-row"><h2 class="tv-row-title">Reprendre la lecture</h2><div class="tv-row-scroller" data-row>${cards}</div></section>`;
}

function errorHtml(message: string): string {
  return `<div class="tv-message"><h2>Oups</h2><p>${esc(message)}</p><button type="button" class="tv-btn tv-btn-primary" data-retry data-autofocus>Réessayer</button></div>`;
}

function setView(seq: number, html: string): boolean {
  if (seq !== renderSeq || !view) return false;
  view.innerHTML = html;
  return true;
}

function focusView(): void {
  if (pendingRestorePath === getPath() && restoreFocus(getPath())) {
    pendingRestorePath = null;
    return;
  }
  pendingRestorePath = null;
  if (view) focusFirst(view);
}

// ─── Accueil ──────────────────────────────────────────────────────────────────

async function renderHome(seq: number): Promise<void> {
  try {
    const [trending, movies, tv] = await Promise.all([getTrending(), getPopular('movie'), getPopular('tv')]);
    if (seq !== renderSeq) return;
    const trendItems = (trending.results || []).filter((item) => item.media_type === 'movie' || item.media_type === 'tv');
    const movieItems = (movies.results || []).filter((item) => item.poster_path).slice(0, 14);
    const tvItems = (tv.results || []).filter((item) => item.poster_path).slice(0, 14);
    const hero = trendItems.find((item) => Boolean(item.backdrop_path)) || trendItems[0];
    let html = '';
    if (hero) {
      const heroType = itemMediaType(hero);
      const backdrop = tmdbImage(hero.backdrop_path, 'w1280');
      const meta = [itemYear(hero), hero.vote_average ? '★ ' + hero.vote_average.toFixed(1) : ''].filter(Boolean).join(' · ');
      html += `<section class="tv-hero">`
        + `${backdrop ? `<img class="tv-hero-bg" src="${esc(backdrop)}" alt="">` : ''}`
        + `<div class="tv-hero-shade"></div>`
        + `<div class="tv-hero-content">`
        + `<div class="tv-kicker">${heroType === 'tv' ? 'Série' : 'Film'} · Tendances</div>`
        + `<h1 class="tv-hero-title">${esc(itemTitle(hero))}</h1>`
        + `<p class="tv-hero-meta">${esc(meta)}</p>`
        + `<p class="tv-hero-overview">${esc(hero.overview || '')}</p>`
        + `<div class="tv-actions">`
        + `<button type="button" class="tv-btn tv-btn-primary" data-autofocus data-href="/title/${heroType}/${hero.id}">Plus d'infos</button>`
        + `<button type="button" class="tv-btn" data-href="/watch/${heroType}/${hero.id}">Lecture</button>`
        + `</div></div></section>`;
    }
    html += resumeRowHtml();
    html += rowHtml('Tendances cette semaine', trendItems.slice(0, 14));
    html += rowHtml('Films populaires', movieItems, 'movie');
    html += rowHtml('Séries populaires', tvItems, 'tv');
    if (setView(seq, html)) focusView();
  } catch {
    if (setView(seq, errorHtml('Impossible de charger le catalogue pour le moment.'))) focusView();
  }
}

// ─── Catalogues ───────────────────────────────────────────────────────────────

async function renderCatalog(seq: number, mediaType: MediaType): Promise<void> {
  try {
    const data = await getPopular(mediaType, 1);
    if (seq !== renderSeq) return;
    const items = (data.results || []).filter((item) => item.poster_path);
    const title = mediaType === 'movie' ? 'Films populaires' : 'Séries populaires';
    const cards = items.map((item, index) => cardHtml(item, mediaType, index === 0)).join('');
    const totalPages = typeof data.total_pages === 'number' ? data.total_pages : 1;
    const more = totalPages > 1 ? '<div class="tv-more-wrap"><button type="button" class="tv-btn tv-more" id="tv-more">Charger plus</button></div>' : '';
    const html = `<section class="tv-page"><h1 class="tv-page-title">${title}</h1><div class="tv-grid" id="tv-catalog-grid">${cards}</div>${more}</section>`;
    if (!setView(seq, html)) return;
    focusView();
    const moreBtn = document.getElementById('tv-more') as HTMLButtonElement | null;
    const grid = document.getElementById('tv-catalog-grid');
    if (moreBtn && grid && totalPages > 1) {
      let page = 1;
      let loading = false;
      moreBtn.addEventListener('click', () => {
        if (loading || page >= totalPages) return;
        loading = true;
        moreBtn.setAttribute('disabled', 'true');
        moreBtn.textContent = 'Chargement…';
        const nextPage = page + 1;
        getPopular(mediaType, nextPage).then((next) => {
          if (seq !== renderSeq) return;
          const moreItems = (next.results || []).filter((item) => item.poster_path);
          if (moreItems.length) {
            const temp = document.createElement('div');
            temp.innerHTML = moreItems.map((item) => cardHtml(item, mediaType)).join('');
            while (temp.firstChild) grid.appendChild(temp.firstChild);
          }
          page = nextPage;
          loading = false;
          const maxPage = typeof next.total_pages === 'number' ? next.total_pages : totalPages;
          if (page >= maxPage) {
            const parent = moreBtn.parentElement;
            if (parent) parent.removeChild(moreBtn);
            const allCards = grid.querySelectorAll<HTMLElement>('.tv-card');
            if (allCards.length) allCards[allCards.length - 1].focus();
          } else {
            moreBtn.removeAttribute('disabled');
            moreBtn.textContent = 'Charger plus';
            moreBtn.focus();
          }
        }).catch(() => {
          if (seq !== renderSeq) return;
          loading = false;
          moreBtn.removeAttribute('disabled');
          moreBtn.textContent = 'Réessayer';
        });
      });
    }
  } catch {
    if (setView(seq, errorHtml('Impossible de charger ce catalogue.'))) focusView();
  }
}

// ─── Fiche ────────────────────────────────────────────────────────────────────

async function renderDetail(seq: number, mediaType: MediaType, id: string): Promise<void> {
  try {
    const item = await getDetails(mediaType, id);
    if (seq !== renderSeq) return;
    const backdrop = tmdbImage(item.backdrop_path, 'w1280');
    const poster = tmdbImage(item.poster_path, 'w342');
    const genres = Array.isArray(item.genres) ? item.genres.map((genre) => genre.name).filter(Boolean).join(' · ') : '';
    const duration = mediaType === 'movie'
      ? (item.runtime ? item.runtime + ' min' : '')
      : (item.number_of_seasons ? item.number_of_seasons + ' saison' + (item.number_of_seasons > 1 ? 's' : '') : '');
    const meta = [
      itemYear(item),
      duration,
      item.vote_average ? '★ ' + item.vote_average.toFixed(1) : '',
      genres,
    ].filter(Boolean).join(' · ');
    const isTv = mediaType === 'tv';
    let playLabel = 'Lecture';
    if (!isTv) {
      const saved = readProgress(progressKey('movie', id, 0, 0));
      if (saved && saved.d && saved.t > 15 && saved.t < saved.d - 20) {
        playLabel = 'Reprendre à ' + formatClock(saved.t);
      }
    }
    const episodesSection = isTv
      ? `<div class="tv-episodes"><h2 class="tv-episodes-title">Épisodes</h2><div class="tv-seasons" id="tv-seasons"></div><div class="tv-episode-list" id="tv-episode-list"></div></div>`
      : '';
    const html = `<section class="tv-detail">`
      + `${backdrop ? `<img class="tv-detail-bg" src="${esc(backdrop)}" alt="">` : ''}`
      + `<div class="tv-detail-shade"></div>`
      + `<div class="tv-detail-content">`
      + `${poster ? `<img class="tv-detail-poster" src="${esc(poster)}" alt="" width="220" height="330">` : ''}`
      + `<div class="tv-detail-info">`
      + `<div class="tv-kicker">${isTv ? 'Série' : 'Film'}</div>`
      + `<h1 class="tv-detail-title">${esc(itemTitle(item))}</h1>`
      + `<p class="tv-detail-meta">${esc(meta)}</p>`
      + `<p class="tv-detail-overview">${esc(item.overview || '')}</p>`
      + `<div class="tv-actions">`
      + `<button type="button" id="tv-detail-play" class="tv-btn tv-btn-primary" data-autofocus data-href="/watch/${mediaType}/${id}">${esc(playLabel)}</button>`
      + `<button type="button" class="tv-btn" data-back>Retour</button>`
      + `</div></div></div>${episodesSection}</section>`;
    if (!setView(seq, html)) return;
    if (isTv && pendingRestorePath === getPath()) {
      // Le bouton d'épisode mémorisé n'existe pas encore : on attend la liste.
      if (restoreFocus(getPath())) pendingRestorePath = null;
    } else {
      focusView();
    }

    if (isTv) {
      const seasonsBox = document.getElementById('tv-seasons');
      const episodesBox = document.getElementById('tv-episode-list');
      const playButton = document.getElementById('tv-detail-play');
      const seasons = Array.isArray(item.seasons) ? item.seasons.filter((season) => season.season_number >= 1) : [];
      const loadSeason = (season: number): void => {
        if (!episodesBox) return;
        episodesBox.innerHTML = '<div class="tv-loading tv-loading-small">Chargement des épisodes…</div>';
        getSeason(id, season).then((data) => {
          if (seq !== renderSeq) return;
          const episodes = (data.episodes || []).filter((episode) => typeof episode.episode_number === 'number');
          if (!episodes.length) {
            episodesBox.innerHTML = '<div class="tv-profiles-hint">Aucun épisode.</div>';
            if (pendingRestorePath === getPath()) {
              pendingRestorePath = null;
              focusView();
            }
            return;
          }
          let resumeEpisode: { number: number; time: number; updatedAt: number } | null = null;
          const cards = episodes.map((episode) => {
            const saved = readProgress(progressKey('tv', id, season, episode.episode_number));
            let pct = 0;
            if (saved && saved.d && saved.t > 10 && saved.t < saved.d - 20) {
              pct = Math.min(100, Math.round((saved.t / saved.d) * 100));
              const updatedAt = saved.updatedAt || 0;
              if (!resumeEpisode || updatedAt > resumeEpisode.updatedAt) {
                resumeEpisode = { number: episode.episode_number, time: saved.t, updatedAt };
              }
            }
            const bar = pct > 0
              ? `<span class="tv-episode-progress"><span class="tv-episode-progress-fill" style="width:${pct}%"></span></span>`
              : '';
            return `<button type="button" class="tv-episode-btn" data-href="/watch/tv/${id}/${season}/${episode.episode_number}">`
              + `<span class="tv-episode-num">E${episode.episode_number}</span>`
              + `<span class="tv-episode-name">${esc(episode.name || 'Épisode ' + episode.episode_number)}</span>`
              + bar
              + `</button>`;
          }).join('');
          if (playButton) {
            if (resumeEpisode) {
              const pick = resumeEpisode as { number: number; time: number; updatedAt: number };
              playButton.setAttribute('data-href', `/watch/tv/${id}/${season}/${pick.number}`);
              playButton.textContent = 'Reprendre S' + (season < 10 ? '0' : '') + season + 'E' + (pick.number < 10 ? '0' : '') + pick.number;
            } else {
              playButton.setAttribute('data-href', `/watch/tv/${id}/${season}/${episodes[0].episode_number}`);
              playButton.textContent = 'Lecture';
            }
          }
          episodesBox.innerHTML = cards;
          if (pendingRestorePath === getPath()) {
            pendingRestorePath = null;
            if (!restoreFocus(getPath())) focusView();
          }
        }).catch(() => {
          if (seq === renderSeq) {
            episodesBox.innerHTML = '<div class="tv-profiles-hint">Épisodes indisponibles.</div>';
            if (pendingRestorePath === getPath()) {
              pendingRestorePath = null;
              focusView();
            }
          }
        });
      };
      if (seasonsBox && seasons.length) {
        seasonsBox.innerHTML = seasons.map((season) => `<button type="button" class="tv-season-btn${season.season_number === 1 ? ' is-selected' : ''}" data-season="${season.season_number}">Saison ${season.season_number}</button>`).join('');
        const seasonButtons = seasonsBox.querySelectorAll<HTMLButtonElement>('[data-season]');
        for (let i = 0; i < seasonButtons.length; i++) {
          seasonButtons[i].addEventListener('click', () => {
            const season = Number(seasonButtons[i].getAttribute('data-season') || '1');
            const all = seasonsBox.querySelectorAll<HTMLButtonElement>('[data-season]');
            for (let j = 0; j < all.length; j++) {
              if (all[j] === seasonButtons[i]) all[j].classList.add('is-selected');
              else all[j].classList.remove('is-selected');
            }
            loadSeason(season);
          });
        }
      }
      loadSeason(1);
    }
  } catch {
    if (setView(seq, errorHtml('Impossible de charger cette fiche.'))) focusView();
  }
}

// ─── Recherche ────────────────────────────────────────────────────────────────

function renderSearch(seq: number): void {
  const html = `<section class="tv-page tv-search-page">`
    + `<h1 class="tv-page-title">Rechercher</h1>`
    + `<form id="tv-search-form" class="tv-search-form" role="search">`
    + `<input id="tv-search-input" class="tv-search-input" type="search" placeholder="Rechercher un film ou une série…" autocomplete="off" spellcheck="false" data-autofocus>`
    + `<button type="submit" class="tv-btn tv-btn-primary">Rechercher</button>`
    + `</form>`
    + `<div id="tv-search-status" class="tv-search-status"></div>`
    + `<div id="tv-search-results" class="tv-grid"></div>`
    + `</section>`;
  if (!setView(seq, html)) return;
  focusView();
  const form = document.getElementById('tv-search-form') as HTMLFormElement | null;
  const input = document.getElementById('tv-search-input') as HTMLInputElement | null;
  const status = document.getElementById('tv-search-status');
  const results = document.getElementById('tv-search-results');
  if (!form || !input || !status || !results) return;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) {
      input.focus();
      return;
    }
    status.textContent = 'Recherche…';
    results.innerHTML = '';
    searchTmdb(query).then((data) => {
      if (seq !== renderSeq) return;
      const items = (data.results || [])
        .filter((item) => (item.media_type === 'movie' || item.media_type === 'tv') && item.poster_path)
        .slice(0, 24);
      status.textContent = items.length ? '' : 'Aucun résultat.';
      results.innerHTML = items.map((item, index) => cardHtml(item, itemMediaType(item), index === 0)).join('');
      if (items.length) focusFirst(results);
      else input.focus();
    }).catch(() => {
      if (seq !== renderSeq) return;
      status.textContent = 'Recherche impossible pour le moment.';
    });
  });
}

// ─── Réglages / Compte ────────────────────────────────────────────────────────

function renderSettings(seq: number): void {
  const token = getStoredToken();
  const profile = getStoredProfile();
  let storedName = '';
  let isVip = false;
  try {
    storedName = localStorage.getItem('user_name') || '';
    isVip = localStorage.getItem('is_vip') === 'true';
  } catch {
    storedName = '';
    isVip = false;
  }
  const name = profile && profile.username ? profile.username : (storedName || 'Mon compte');
  const avatar = profile && profile.avatar ? profile.avatar : '';
  let html = '<section class="tv-page tv-settings"><h1 class="tv-page-title">Réglages</h1>';
  if (!token) {
    html += `<div class="tv-panel"><h2 class="tv-panel-title">Compte</h2>`
      + `<p class="tv-panel-text">Tu n'es pas connecté. Connecte la TV avec ton téléphone en scannant un QR code.</p>`
      + `<div class="tv-actions"><button type="button" class="tv-btn tv-btn-primary" data-autofocus data-href="/login">Se connecter avec mon téléphone</button></div></div>`;
  } else {
    html += `<div class="tv-panel"><h2 class="tv-panel-title">Compte</h2>`
      + `<div class="tv-account"><div class="tv-account-avatar">${avatar ? `<img src="${esc(avatar)}" alt="">` : esc(name.charAt(0).toUpperCase())}</div>`
      + `<div class="tv-account-info"><div class="tv-account-name">${esc(name)}${isVip ? ' <span class="tv-badge">VIP</span>' : ''}</div><div class="tv-account-sub">Connecté</div></div></div>`
      + `<div id="tv-profiles" class="tv-profiles"></div>`
      + `<div class="tv-actions"><button type="button" class="tv-btn" data-autofocus data-back>Retour</button>`
      + `<button type="button" class="tv-btn tv-btn-danger" id="tv-logout">Se déconnecter</button></div></div>`;
  }
  if (isVip) {
    html += `<div class="tv-panel"><h2 class="tv-panel-title">Clé VIP</h2>`
      + `<p class="tv-panel-text">VIP actif : les sources embed sont résolues par le serveur Movix.</p>`
      + `<div class="tv-actions"><button type="button" class="tv-btn tv-btn-danger" id="tv-vip-remove">Retirer la clé VIP</button></div></div>`;
  } else {
    html += `<div class="tv-panel"><h2 class="tv-panel-title">Clé VIP</h2>`
      + `<p class="tv-panel-text">Entre une clé VIP pour débloquer les sources embed (résolues par le serveur Movix).</p>`
      + `<div class="tv-vip-form"><input id="tv-vip-input" class="tv-search-input tv-vip-input" type="text" placeholder="VIP-…" autocomplete="off" spellcheck="false">`
      + `<button type="button" class="tv-btn tv-btn-primary" id="tv-vip-activate">Activer</button></div>`
      + `<p id="tv-vip-msg" class="tv-vip-msg"></p></div>`;
  }
  html += `<div class="tv-panel"><h2 class="tv-panel-title">Application</h2>`
    + `<p class="tv-panel-text">Movix TV pour webOS — interface allégée (accueil, catalogues, fiches, recherche, compte).</p></div></section>`;
  if (!setView(seq, html)) return;
  focusView();

  const vipInput = document.getElementById('tv-vip-input') as HTMLInputElement | null;
  const vipMsg = document.getElementById('tv-vip-msg');
  const activateVip = (): void => {
    if (!vipInput) return;
    const key = vipInput.value.trim();
    if (!key) {
      if (vipMsg) vipMsg.textContent = 'Entre une clé VIP.';
      return;
    }
    if (vipMsg) vipMsg.textContent = 'Vérification…';
    void verifyVipKey(key).then((result) => {
      if (seq !== renderSeq) return;
      if (result && result.vip === true) {
        try {
          localStorage.setItem('access_code', key);
          localStorage.setItem('is_vip', 'true');
          if (result.expiresAt) {
            const expires = new Date(result.expiresAt);
            localStorage.setItem('access_code_expires', isNaN(expires.getTime()) ? 'never' : expires.toISOString());
          } else {
            localStorage.setItem('access_code_expires', 'never');
          }
        } catch {
          // Stockage indisponible : la clé reste valable pour la session ?
        }
        render();
      } else if (vipMsg) {
        vipMsg.textContent = 'Clé VIP invalide ou expirée.';
      }
    });
  };
  const vipActivate = document.getElementById('tv-vip-activate');
  if (vipActivate) vipActivate.addEventListener('click', activateVip);
  if (vipInput) {
    vipInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        activateVip();
      }
    });
  }
  const vipRemove = document.getElementById('tv-vip-remove');
  if (vipRemove) {
    vipRemove.addEventListener('click', () => {
      try {
        localStorage.removeItem('is_vip');
        localStorage.removeItem('access_code');
        localStorage.removeItem('access_code_expires');
      } catch {
        // ignore
      }
      render();
    });
  }

  const logout = document.getElementById('tv-logout');
  if (logout) {
    logout.addEventListener('click', () => {
      logout.setAttribute('disabled', 'true');
      void deleteCurrentSession().then(() => {
        clearSessionStorage();
        navigate('/');
      });
    });
  }

  const profilesBox = document.getElementById('tv-profiles');
  if (token && profilesBox) {
    profilesBox.innerHTML = '<div class="tv-profiles-title">Choisir le profil</div><div class="tv-profiles-hint">Chargement…</div>';
    fetchProfiles().then((profiles: Profile[]) => {
      if (seq !== renderSeq) return;
      if (!profiles.length) {
        profilesBox.innerHTML = '';
        return;
      }
      let selected = '';
      try {
        selected = localStorage.getItem('selected_profile_id') || '';
      } catch {
        selected = '';
      }
      const buttons = profiles.map((item) => `<button type="button" class="tv-profile-btn${item.id === selected ? ' is-selected' : ''}" data-profile-id="${esc(item.id)}">`
        + `<span class="tv-profile-avatar">${item.avatar ? `<img src="${esc(item.avatar)}" alt="">` : esc((item.name || '?').charAt(0).toUpperCase())}</span>`
        + `<span class="tv-profile-name">${esc(item.name || 'Profil')}</span></button>`).join('');
      profilesBox.innerHTML = `<div class="tv-profiles-title">Choisir le profil</div><div class="tv-profiles-list">${buttons}</div>`;
      const profileButtons = profilesBox.querySelectorAll<HTMLButtonElement>('[data-profile-id]');
      for (let i = 0; i < profileButtons.length; i++) {
        profileButtons[i].addEventListener('click', () => {
          const id = profileButtons[i].getAttribute('data-profile-id');
          if (!id) return;
          try {
            localStorage.setItem('selected_profile_id', id);
          } catch {
            // ignore
          }
          render();
        });
      }
    }).catch(() => {
      if (seq === renderSeq) profilesBox.innerHTML = '';
    });
  }
}

// ─── Connexion tvLink (QR + code + poll) ──────────────────────────────────────

function verificationUrlFor(pairing: TvLinkStart): string {
  if (/^https?:\/\//i.test(pairing.verificationUrl)) return pairing.verificationUrl;
  return `${window.location.origin}/tv?code=${encodeURIComponent(pairing.userCode)}`;
}

function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host + parsed.pathname;
  } catch {
    return url;
  }
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest}`;
}

function renderLogin(seq: number): void {
  const html = `<section class="tv-login"><div class="tv-login-card">`
    + `<h1 class="tv-login-title">Connecter cette TV</h1>`
    + `<p class="tv-login-subtitle">Valide la connexion depuis ton téléphone, où tu es déjà connecté à Movix.</p>`
    + `<div id="tv-login-body" class="tv-login-body"><div class="tv-loading">Préparation du code…</div></div>`
    + `</div></section>`;
  if (!setView(seq, html)) return;
  const body = document.getElementById('tv-login-body');
  if (!body) return;

  let cancelled = false;
  let redirectTimer: number | undefined;
  let pollTimer: number | undefined;
  let countdownTimer: number | undefined;
  let renewals = 0;

  const stop = () => {
    cancelled = true;
    if (redirectTimer !== undefined) window.clearTimeout(redirectTimer);
    if (pollTimer !== undefined) window.clearTimeout(pollTimer);
    if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
  };
  cleanupFns.push(stop);

  const showError = (message: string) => {
    if (cancelled) return;
    body.innerHTML = `<div class="tv-login-error"><p>${esc(message)}</p>`
      + `<div class="tv-actions"><button type="button" class="tv-btn tv-btn-primary" id="tv-login-retry" data-autofocus>Nouveau code</button>`
      + `<button type="button" class="tv-btn" data-back>Retour</button></div></div>`;
    const retry = document.getElementById('tv-login-retry');
    if (retry) {
      retry.addEventListener('click', () => {
        renewals = 0;
        stop();
        render();
      });
    }
    focusFirst(body);
  };

  const MAX_AUTO_RENEWALS = 3;
  const SLOW_DOWN_STEP_MS = 5000;
  const REDIRECT_DELAY_MS = 1100;

  const run = async () => {
    if (cancelled) return;
    body.innerHTML = '<div class="tv-loading">Préparation du code…</div>';
    let started: TvLinkStart;
    try {
      started = await startTvLink('Movix TV (webOS)');
    } catch {
      showError('Impossible de joindre le serveur.');
      return;
    }
    if (cancelled) return;
    const url = verificationUrlFor(started);
    let secondsLeft = Math.max(0, Math.round(started.expiresIn));
    body.innerHTML = `<div class="tv-login-grid">`
      + `<div class="tv-qr-box" id="tv-qr-box"><div class="tv-loading">QR…</div></div>`
      + `<div class="tv-login-info">`
      + `<p class="tv-login-scan">Scanne ce QR code avec ton téléphone</p>`
      + `<p class="tv-login-or">ou ouvre cette adresse : <span class="tv-login-host">${esc(displayUrl(url))}</span></p>`
      + `<div class="tv-code" aria-live="polite">${started.userCode.split('').map((ch) => `<span class="tv-code-char">${esc(ch)}</span>`).join('')}</div>`
      + `<p class="tv-login-countdown" id="tv-login-countdown">Code valable encore ${formatCountdown(secondsLeft)}</p>`
      + `<p class="tv-login-waiting">En attente de validation…</p>`
      + `</div></div>`;

    const countdownEl = document.getElementById('tv-login-countdown');
    countdownTimer = window.setInterval(() => {
      if (cancelled) return;
      if (secondsLeft > 0) secondsLeft -= 1;
      if (countdownEl) countdownEl.textContent = 'Code valable encore ' + formatCountdown(secondsLeft);
    }, 1000);

    const qrBox = document.getElementById('tv-qr-box');
    try {
      // @ts-expect-error -- qrcode est publié sans types et @types/qrcode n'est pas installé.
      const { default: QRCode } = (await import('qrcode')) as QrCodeModule;
      const dataUrl = await QRCode.toDataURL(url, {
        width: 340,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0a0a0a', light: '#ffffff' },
      });
      if (!cancelled && qrBox) qrBox.innerHTML = `<img src="${dataUrl}" alt="QR code de connexion" width="300" height="300">`;
    } catch {
      if (!cancelled && qrBox) qrBox.innerHTML = '';
    }

    let intervalMs = Math.max(1, started.interval) * 1000;
    const tick = async () => {
      if (cancelled) return;
      try {
        const result = await pollTvLink(started.deviceCode);
        if (cancelled) return;
        if (result.status === 'approved') {
          try {
            persistTvLinkedSession(result);
          } catch {
            showError('Connexion impossible : session incomplète.');
            return;
          }
          body.innerHTML = '<div class="tv-login-success"><div class="tv-login-success-icon">✓</div><p>TV connectée !</p></div>';
          redirectTimer = window.setTimeout(() => {
            if (!cancelled) navigate('/');
          }, REDIRECT_DELAY_MS);
          return;
        }
        if (result.status === 'expired') {
          if (renewals < MAX_AUTO_RENEWALS) {
            renewals += 1;
            if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
            void run();
          } else {
            showError('Le code a expiré.');
          }
          return;
        }
        if (result.status === 'slow_down') intervalMs += SLOW_DOWN_STEP_MS;
      } catch {
        // Réseau instable : nouvel essai au tick suivant.
      }
      pollTimer = window.setTimeout(tick, intervalMs);
    };
    pollTimer = window.setTimeout(tick, intervalMs);
  };

  void run();
}

// ─── Lecteur vidéo ────────────────────────────────────────────────────────────

function formatClock(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const rest = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const tail = (rest < 10 ? '0' : '') + rest;
  if (hours > 0) return hours + ':' + (minutes < 10 ? '0' : '') + minutes + ':' + tail;
  return minutes + ':' + tail;
}

interface PlaySource {
  label: string;
  url: string;
  kind: 'file' | 'hls';
}

function progressKey(mediaType: MediaType, id: string, season: number, episode: number): string {
  return 'tvapp_progress_' + mediaType + '_' + id + (mediaType === 'tv' ? '_' + season + '_' + episode : '');
}

interface ProgressEntry {
  t: number;
  d?: number;
  title?: string;
  poster?: string | null;
  updatedAt?: number;
}

function readProgress(key: string): ProgressEntry | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { t?: unknown; d?: unknown; updatedAt?: unknown };
    const t = typeof parsed.t === 'number' && isFinite(parsed.t) ? parsed.t : 0;
    if (t <= 0) return null;
    return {
      t,
      d: typeof parsed.d === 'number' ? parsed.d : undefined,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

function writeProgress(key: string, value: ProgressEntry | null): void {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Stockage indisponible : la lecture continue sans reprise.
  }
}

async function renderWatch(seq: number, mediaType: MediaType, id: string, season: number, episode: number): Promise<void> {
  document.documentElement.classList.add('tv-player-active');
  document.body.classList.add('tv-player-active');
  cleanupFns.push(() => {
    document.documentElement.classList.remove('tv-player-active');
    document.body.classList.remove('tv-player-active');
  });

  const html = `<section class="tv-player">`
    + `<video id="tv-video" class="tv-video" playsinline preload="metadata"></video>`
    + `<div class="tv-player-top"><button type="button" class="tv-btn tv-player-back" data-back>Retour</button><span class="tv-player-title" id="tv-player-title">Chargement…</span></div>`
    + `<div class="tv-player-status" id="tv-player-status">Recherche des sources…</div>`
    + `<div class="tv-player-controls" id="tv-player-controls">`
    + `<div class="tv-progress"><div class="tv-progress-fill" id="tv-progress-fill"></div></div>`
    + `<div class="tv-controls-row"><span id="tv-time">0:00 / 0:00</span><span id="tv-source-label"></span>`
    + `<span class="tv-controls-help">OK : lecture/pause · ←/→ : ±10 s · ↑/↓ : ±60 s · Retour : quitter</span></div>`
    + `</div></section>`;
  if (!setView(seq, html)) return;

  const videoEl = document.getElementById('tv-video') as HTMLVideoElement | null;
  const statusEl = document.getElementById('tv-player-status');
  const titleEl = document.getElementById('tv-player-title');
  const timeEl = document.getElementById('tv-time');
  const sourceLabel = document.getElementById('tv-source-label');
  const progressFill = document.getElementById('tv-progress-fill');
  const controlsEl = document.getElementById('tv-player-controls');
  if (!videoEl) return;
  const video: HTMLVideoElement = videoEl;

  const showStatus = (text: string | null): void => {
    if (!statusEl) return;
    if (text) {
      statusEl.textContent = text;
      statusEl.classList.add('is-visible');
    } else {
      statusEl.classList.remove('is-visible');
    }
  };

  let metaTitle = '';
  let metaPoster: string | null = null;
  void getDetails(mediaType, id).then((item) => {
    if (seq !== renderSeq) return;
    metaTitle = itemTitle(item);
    metaPoster = item.poster_path || null;
    if (!titleEl) return;
    const suffix = mediaType === 'tv'
      ? ` — S${(season < 10 ? '0' : '') + season}E${(episode < 10 ? '0' : '') + episode}`
      : '';
    titleEl.textContent = metaTitle + suffix;
  }).catch(() => { /* titre facultatif */ });

  const vipKey = getVipKey();
  let embedsLoaded = false;
  const sources: PlaySource[] = [];
  const embedSources: ResolvedSource[] = [];
  const addSource = (source: PlaySource): void => {
    if (sources.some((existing) => existing.url === source.url)) return;
    sources.push(source);
  };

  // Avec une clé VIP, les sources embed résolues par le serveur sont essayées
  // en premier ; SwiftFlux et les MP4 directs restent en repli. Sans clé, pas
  // d'appel aux routes embed (l'API ne résoudrait rien).
  const embedsPromise: Promise<void> = vipKey
    ? fetchResolvedEmbedSources(
        mediaType,
        id,
        mediaType === 'tv' ? season : undefined,
        mediaType === 'tv' ? episode : undefined,
        vipKey,
      )
        .then((list) => {
          if (seq !== renderSeq) return;
          list.forEach((source: ResolvedSource) => embedSources.push(source));
        })
        .catch(() => { /* ignore */ })
        .then(() => { embedsLoaded = true; })
    : Promise.resolve().then(() => { embedsLoaded = true; });

  // Avec VIP, on attend les embeds au plus 6 s : au-delà on démarre sur
  // SwiftFlux/MP4 et les embeds s'ajoutent en repli quand ils arrivent.
  let embedWait: Promise<void>;
  if (vipKey) {
    embedWait = new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = window.setTimeout(finish, 6000);
      cleanupFns.push(() => window.clearTimeout(timer));
      void embedsPromise.then(() => {
        window.clearTimeout(timer);
        finish();
      });
    });
  } else {
    embedWait = Promise.resolve();
  }

  const [swift, direct] = await Promise.all([
    resolveSwiftFlux(mediaType, id, season, episode, 0),
    fetchDirectMp4Links(mediaType, id, season, episode),
  ]);
  if (seq !== renderSeq) return;

  if (vipKey) {
    showStatus('Recherche des sources embed (VIP)…');
    await embedWait;
    if (seq !== renderSeq) return;
    embedSources.forEach(addSource);
  }
  if (swift) {
    const parts = ['SwiftFlux', swift.language || '', swift.label || swift.quality || ''].filter(Boolean);
    addSource({ label: parts.join(' · '), url: swift.url, kind: 'file' });
  }
  direct.forEach((url, index) => addSource({ label: 'MP4 direct ' + (index + 1), url, kind: 'file' }));
  void embedsPromise.then(() => {
    if (seq !== renderSeq) return;
    embedSources.forEach(addSource);
  });

  if (sources.length === 0) {
    showStatus(vipKey
      ? 'Aucune source disponible pour ce titre.'
      : 'Aucune source disponible (active une clé VIP pour les sources embed).');
    return;
  }

  const pKey = progressKey(mediaType, id, season, episode);
  let sourceIndex = 0;
  let activeSource: PlaySource | null = null;
  let hideTimer: number | undefined;
  let hlsInstance: { destroy: () => void } | null = null;
  let lastSavedAt = 0;

  const destroyHls = (): void => {
    if (hlsInstance) {
      try { hlsInstance.destroy(); } catch { /* ignore */ }
      hlsInstance = null;
    }
  };

  const showControls = (): void => {
    if (controlsEl) controlsEl.classList.add('is-visible');
    if (hideTimer !== undefined) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      if (controlsEl && !video.paused) controlsEl.classList.remove('is-visible');
    }, 3500);
  };
  const updateTime = (): void => {
    if (timeEl) timeEl.textContent = formatClock(video.currentTime) + ' / ' + formatClock(video.duration || 0);
    if (progressFill) {
      const pct = video.duration ? Math.min(100, (video.currentTime / video.duration) * 100) : 0;
      progressFill.style.width = pct + '%';
    }
  };
  const saveProgress = (force = false): void => {
    if (!video.duration || !isFinite(video.duration) || video.currentTime < 5) return;
    const now = Date.now();
    if (!force && now - lastSavedAt < 5000) return;
    lastSavedAt = now;
    writeProgress(pKey, {
      t: video.currentTime,
      d: video.duration,
      title: metaTitle || undefined,
      poster: metaPoster,
      updatedAt: now,
    });
  };
  const playVideo = (): void => {
    const promise = video.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(() => {
        showStatus('Appuie sur OK pour lancer la lecture.');
      });
    }
  };

  function handleSourceError(): void {
    if (seq !== renderSeq) return;
    if (sourceIndex >= sources.length || sources[sourceIndex] !== activeSource) return;
    destroyHls();
    sourceIndex += 1;
    if (sourceIndex >= sources.length && !embedsLoaded && vipKey) {
      showStatus('Recherche des sources embed (VIP)…');
      void embedsPromise.then(() => {
        if (seq !== renderSeq) return;
        if (sourceIndex < sources.length) startPlayback();
        else showStatus('Lecture impossible : aucune source ne répond.');
      });
      return;
    }
    if (sourceIndex < sources.length) {
      startPlayback();
      return;
    }
    showStatus('Lecture impossible : aucune source ne répond.');
  }

  function startPlayback(): void {
    const source = sources[sourceIndex];
    if (!source) return;
    activeSource = source;
    if (sourceLabel) sourceLabel.textContent = source.label;
    showStatus('Chargement de la source…');
    destroyHls();

    if (source.kind === 'hls') {
      void import('hls.js').then((mod) => {
        if (seq !== renderSeq || activeSource !== source) return;
        const HlsClass = mod.default;
        if (HlsClass && typeof HlsClass.isSupported === 'function' && HlsClass.isSupported()) {
          const hls = new HlsClass({ enableWorker: true });
          hlsInstance = hls;
          hls.on(HlsClass.Events.ERROR, (_event, data) => {
            if (data && data.fatal) {
              try { hls.destroy(); } catch { /* ignore */ }
              if (hlsInstance === hls) hlsInstance = null;
              handleSourceError();
            }
          });
          hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
            if (seq === renderSeq && activeSource === source) playVideo();
          });
          hls.loadSource(source.url);
          hls.attachMedia(video);
          return;
        }
        video.src = source.url;
        video.load();
        playVideo();
      }).catch(() => {
        if (seq !== renderSeq || activeSource !== source) return;
        video.src = source.url;
        video.load();
        playVideo();
      });
      return;
    }

    video.src = mediaPlaybackUrl(source.url);
    video.load();
    playVideo();
  }

  let resumeTarget: number | null = null;
  const tryResume = (): void => {
    if (resumeTarget === null || seq !== renderSeq) return;
    if (video.readyState < 3 || video.seekable.length === 0) return;
    const target = resumeTarget;
    let reachable = false;
    for (let i = 0; i < video.seekable.length; i++) {
      if (target >= video.seekable.start(i) && target <= video.seekable.end(i)) {
        reachable = true;
        break;
      }
    }
    if (!reachable) return;
    resumeTarget = null;
    if (target > 0 && target < (video.duration || Infinity) - 5) {
      video.currentTime = target;
      showStatus('Reprise à ' + formatClock(target));
      const resumeTimer = window.setTimeout(() => {
        if (seq === renderSeq) showStatus(null);
      }, 2200);
      cleanupFns.push(() => window.clearTimeout(resumeTimer));
    }
  };
  video.addEventListener('loadedmetadata', () => {
    if (seq !== renderSeq) return;
    showStatus(null);
    const saved = readProgress(pKey);
    const duration = video.duration || 0;
    if (saved && saved.t > 15 && duration > 0 && saved.t < duration - 30) {
      resumeTarget = saved.t;
    }
    updateTime();
    showControls();
  });
  video.addEventListener('canplay', () => showStatus(null));
  video.addEventListener('canplaythrough', tryResume);
  video.addEventListener('waiting', () => showStatus('Mise en mémoire tampon…'));
  video.addEventListener('playing', () => {
    showStatus(null);
    showControls();
    tryResume();
  });
  video.addEventListener('timeupdate', () => {
    updateTime();
    saveProgress();
  });
  video.addEventListener('pause', () => saveProgress(true));
  video.addEventListener('error', () => handleSourceError());
  video.addEventListener('ended', () => {
    if (seq !== renderSeq) return;
    writeProgress(pKey, null);
    if (mediaType !== 'tv') {
      showStatus('Lecture terminée.');
      if (controlsEl) controlsEl.classList.add('is-visible');
      return;
    }
    showStatus('Épisode terminé. Passage à l’épisode suivant…');
    void getSeason(id, season).then((data) => {
      if (seq !== renderSeq) return;
      const numbers = (data.episodes || [])
        .map((item) => item.episode_number)
        .filter((num): num is number => typeof num === 'number')
        .sort((a, b) => a - b);
      const next = numbers.find((num) => num > episode);
      if (!next) {
        showStatus('Dernier épisode de la saison.');
        if (controlsEl) controlsEl.classList.add('is-visible');
        return;
      }
      const nextLabel = 'S' + (season < 10 ? '0' : '') + season + 'E' + (next < 10 ? '0' : '') + next;
      let remaining = 4;
      showStatus('Épisode suivant ' + nextLabel + ' dans ' + remaining + ' s…');
      const countdown = window.setInterval(() => {
        remaining -= 1;
        if (remaining > 0) showStatus('Épisode suivant ' + nextLabel + ' dans ' + remaining + ' s…');
      }, 1000);
      cleanupFns.push(() => window.clearInterval(countdown));
      const nextTimer = window.setTimeout(() => {
        if (seq === renderSeq) window.location.hash = '#/watch/tv/' + id + '/' + season + '/' + next;
      }, 4000);
      cleanupFns.push(() => window.clearTimeout(nextTimer));
    }).catch(() => {
      if (seq === renderSeq) showStatus('Lecture terminée.');
    });
  });

  const onKey = (event: KeyboardEvent): void => {
    const key = event.key;
    const code = event.keyCode;
    const isBack = key === 'Escape' || key === 'GoBack' || key === 'BrowserBack' || code === 461 || code === 10009;
    if (isBack) {
      event.preventDefault();
      event.stopPropagation();
      goBack();
      return;
    }
    if (key === 'Enter' || key === ' ' || key === 'MediaPlayPause') {
      event.preventDefault();
      event.stopPropagation();
      if (video.paused) {
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') promise.catch(() => { /* ignore */ });
      } else {
        video.pause();
      }
      showControls();
      return;
    }
    if (key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      video.currentTime = Math.max(0, video.currentTime - 10);
      showControls();
      return;
    }
    if (key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      video.currentTime = isFinite(video.duration)
        ? Math.min(video.duration, video.currentTime + 10)
        : video.currentTime + 10;
      showControls();
      return;
    }
    if (key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      video.currentTime = Math.max(0, video.currentTime - 60);
      showControls();
      return;
    }
    if (key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      video.currentTime = isFinite(video.duration)
        ? Math.min(video.duration, video.currentTime + 60)
        : video.currentTime + 60;
      showControls();
    }
  };
  document.addEventListener('keydown', onKey, true);
  cleanupFns.push(() => document.removeEventListener('keydown', onKey, true));
  cleanupFns.push(() => {
    saveProgress(true);
    if (hideTimer !== undefined) window.clearTimeout(hideTimer);
    destroyHls();
    video.pause();
    video.removeAttribute('src');
    video.load();
  });

  startPlayback();
}

// ─── En-tête, routeur, montage ────────────────────────────────────────────────

function updateHeader(): void {
  const chip = document.getElementById('tv-profile-chip');
  if (!chip) return;
  if (!getStoredToken()) {
    chip.innerHTML = '<span class="tv-chip-label">Connexion</span>';
    chip.setAttribute('data-href', '/login');
    return;
  }
  const profile = getStoredProfile();
  let name = profile && profile.username ? profile.username : '';
  if (!name) {
    try {
      name = localStorage.getItem('user_name') || 'Profil';
    } catch {
      name = 'Profil';
    }
  }
  const avatar = profile && profile.avatar ? profile.avatar : '';
  chip.setAttribute('data-href', '/settings');
  chip.innerHTML = `${avatar ? `<img class="tv-avatar" src="${esc(avatar)}" alt="">` : `<span class="tv-avatar tv-avatar-fallback">${esc(name.charAt(0).toUpperCase())}</span>`}`
    + `<span class="tv-chip-label">${esc(name)}</span>`;
}

function setActiveNav(path: string): void {
  let active = '';
  if (path === '/') active = '/';
  else if (path.indexOf('/movies') === 0) active = '/movies';
  else if (path === '/tv' || path.indexOf('/title/tv') === 0 || path.indexOf('/watch/tv') === 0) active = '/tv';
  else if (path.indexOf('/search') === 0) active = '/search';
  else if (path.indexOf('/settings') === 0 || path.indexOf('/login') === 0) active = '/settings';
  const buttons = document.querySelectorAll<HTMLElement>('[data-nav]');
  for (let i = 0; i < buttons.length; i++) {
    if (buttons[i].getAttribute('data-nav') === active) buttons[i].classList.add('is-active');
    else buttons[i].classList.remove('is-active');
  }
}

function render(): void {
  const seq = ++renderSeq;
  cleanup();
  updateHeader();
  if (!view) return;
  const path = getPath();
  setActiveNav(path);
  window.scrollTo(0, 0);

  const detailMatch = path.match(/^\/title\/(movie|tv)\/(\d+)$/);
  const watchMatch = path.match(/^\/watch\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?$/);

  if (path === '/') {
    view.innerHTML = '<div class="tv-loading">Chargement…</div>';
    void renderHome(seq);
  } else if (path === '/movies') {
    view.innerHTML = '<div class="tv-loading">Chargement…</div>';
    void renderCatalog(seq, 'movie');
  } else if (path === '/tv') {
    view.innerHTML = '<div class="tv-loading">Chargement…</div>';
    void renderCatalog(seq, 'tv');
  } else if (path === '/search') {
    renderSearch(seq);
  } else if (path === '/settings') {
    renderSettings(seq);
  } else if (path === '/login') {
    renderLogin(seq);
  } else if (detailMatch) {
    view.innerHTML = '<div class="tv-loading">Chargement…</div>';
    void renderDetail(seq, detailMatch[1] as MediaType, detailMatch[2]);
  } else if (watchMatch) {
    const watchSeason = watchMatch[3] ? Number(watchMatch[3]) : 1;
    const watchEpisode = watchMatch[4] ? Number(watchMatch[4]) : 1;
    void renderWatch(seq, watchMatch[1] as MediaType, watchMatch[2], watchSeason, watchEpisode);
  } else {
    if (setView(seq, errorHtml('Page introuvable.'))) focusView();
  }
}

function mount(): void {
  const app = document.getElementById('tv-app');
  if (!app) return;
  app.innerHTML = `<header class="tv-header">`
    + `<div class="tv-brand">MOVIX<span class="tv-brand-tv">TV</span></div>`
    + `<nav class="tv-nav" aria-label="Navigation">`
    + `<button type="button" class="tv-nav-btn" data-nav="/" data-href="/">Accueil</button>`
    + `<button type="button" class="tv-nav-btn" data-nav="/movies" data-href="/movies">Films</button>`
    + `<button type="button" class="tv-nav-btn" data-nav="/tv" data-href="/tv">Séries</button>`
    + `<button type="button" class="tv-nav-btn" data-nav="/search" data-href="/search">Rechercher</button>`
    + `<button type="button" class="tv-nav-btn" data-nav="/settings" data-href="/settings">Réglages</button>`
    + `</nav>`
    + `<button type="button" id="tv-profile-chip" class="tv-profile-chip" data-href="/login"></button>`
    + `</header><main id="tv-view" class="tv-view"></main>`;

  view = document.getElementById('tv-view');
  initSpatialNav(() => goBack());

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target || !target.closest) return;
    const back = target.closest('[data-back]');
    if (back) {
      event.preventDefault();
      goBack();
      return;
    }
    const retry = target.closest('[data-retry]');
    if (retry) {
      event.preventDefault();
      render();
      return;
    }
    const link = target.closest('[data-href]') as HTMLElement | null;
    if (link) {
      const href = link.getAttribute('data-href');
      if (href) {
        event.preventDefault();
        navigate(href);
      }
    }
  });

  window.addEventListener('hashchange', () => {
    render();
  });

  render();
}

mount();
