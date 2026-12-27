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
  getDetails,
  getPopular,
  getSeason,
  getStoredToken,
  getTrending,
  mediaPlaybackUrl,
  resolveSwiftFlux,
  searchTmdb,
  tmdbImage,
  type MediaType,
  type Profile,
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
  navStack.push(getPath());
  window.location.hash = '#' + path;
}

function goBack(): void {
  if (navStack.length > 0) {
    const previous = navStack.pop() as string;
    window.location.hash = '#' + previous;
    return;
  }
  if (getPath() !== '/') {
    window.location.hash = '#/';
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

function errorHtml(message: string): string {
  return `<div class="tv-message"><h2>Oups</h2><p>${esc(message)}</p><button type="button" class="tv-btn tv-btn-primary" data-retry data-autofocus>Réessayer</button></div>`;
}

function setView(seq: number, html: string): boolean {
  if (seq !== renderSeq || !view) return false;
  view.innerHTML = html;
  return true;
}

function focusView(): void {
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
    const html = `<section class="tv-page"><h1 class="tv-page-title">${title}</h1><div class="tv-grid">${cards}</div></section>`;
    if (setView(seq, html)) focusView();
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
      + `<button type="button" id="tv-detail-play" class="tv-btn tv-btn-primary" data-autofocus data-href="/watch/${mediaType}/${id}">Lecture</button>`
      + `<button type="button" class="tv-btn" data-back>Retour</button>`
      + `</div></div></div>${episodesSection}</section>`;
    if (!setView(seq, html)) return;
    focusView();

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
            return;
          }
          if (playButton) playButton.setAttribute('data-href', `/watch/tv/${id}/${season}/${episodes[0].episode_number}`);
          episodesBox.innerHTML = episodes.map((episode) => `<button type="button" class="tv-episode-btn" data-href="/watch/tv/${id}/${season}/${episode.episode_number}">`
            + `<span class="tv-episode-num">E${episode.episode_number}</span>`
            + `<span class="tv-episode-name">${esc(episode.name || 'Épisode ' + episode.episode_number)}</span>`
            + `</button>`).join('');
        }).catch(() => {
          if (seq === renderSeq) episodesBox.innerHTML = '<div class="tv-profiles-hint">Épisodes indisponibles.</div>';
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
  html += `<div class="tv-panel"><h2 class="tv-panel-title">Application</h2>`
    + `<p class="tv-panel-text">Movix TV pour webOS — interface allégée (accueil, catalogues, fiches, recherche, compte).</p></div></section>`;
  if (!setView(seq, html)) return;
  focusView();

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

  const video = document.getElementById('tv-video') as HTMLVideoElement | null;
  const statusEl = document.getElementById('tv-player-status');
  const titleEl = document.getElementById('tv-player-title');
  const timeEl = document.getElementById('tv-time');
  const sourceLabel = document.getElementById('tv-source-label');
  const progressFill = document.getElementById('tv-progress-fill');
  const controlsEl = document.getElementById('tv-player-controls');
  if (!video) return;

  const showStatus = (text: string | null): void => {
    if (!statusEl) return;
    if (text) {
      statusEl.textContent = text;
      statusEl.classList.add('is-visible');
    } else {
      statusEl.classList.remove('is-visible');
    }
  };

  void getDetails(mediaType, id).then((item) => {
    if (seq !== renderSeq || !titleEl) return;
    const suffix = mediaType === 'tv'
      ? ` — S${(season < 10 ? '0' : '') + season}E${(episode < 10 ? '0' : '') + episode}`
      : '';
    titleEl.textContent = itemTitle(item) + suffix;
  }).catch(() => { /* titre facultatif */ });

  const [swift, direct] = await Promise.all([
    resolveSwiftFlux(mediaType, id, season, episode, 0),
    fetchDirectMp4Links(mediaType, id, season, episode),
  ]);
  if (seq !== renderSeq) return;

  const sources: Array<{ label: string; url: string }> = [];
  if (swift) {
    const parts = ['SwiftFlux', swift.language || '', swift.label || swift.quality || ''].filter(Boolean);
    sources.push({ label: parts.join(' · '), url: swift.url });
  }
  direct.forEach((url, index) => {
    if (!sources.some((source) => source.url === url)) sources.push({ label: 'MP4 direct ' + (index + 1), url });
  });
  if (!sources.length) {
    showStatus('Aucune source disponible pour ce titre.');
    return;
  }

  let sourceIndex = 0;
  let hideTimer: number | undefined;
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
  const startPlayback = (): void => {
    const source = sources[sourceIndex];
    if (!source) return;
    if (sourceLabel) sourceLabel.textContent = source.label;
    showStatus('Chargement de la source…');
    video.src = mediaPlaybackUrl(source.url);
    video.load();
    const promise = video.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(() => {
        showStatus('Appuie sur OK pour lancer la lecture.');
      });
    }
  };

  video.addEventListener('loadedmetadata', () => {
    if (seq !== renderSeq) return;
    showStatus(null);
    updateTime();
    showControls();
  });
  video.addEventListener('canplay', () => showStatus(null));
  video.addEventListener('waiting', () => showStatus('Mise en mémoire tampon…'));
  video.addEventListener('playing', () => {
    showStatus(null);
    showControls();
  });
  video.addEventListener('timeupdate', updateTime);
  video.addEventListener('error', () => {
    if (seq !== renderSeq) return;
    sourceIndex += 1;
    if (sourceIndex < sources.length) {
      startPlayback();
      return;
    }
    showStatus('Lecture impossible : aucune source ne répond.');
  });
  video.addEventListener('ended', () => {
    showStatus('Lecture terminée.');
    if (controlsEl) controlsEl.classList.add('is-visible');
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
    if (hideTimer !== undefined) window.clearTimeout(hideTimer);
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
