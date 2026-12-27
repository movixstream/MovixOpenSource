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
  fetchProfiles,
  getDetails,
  getPopular,
  getStoredToken,
  getTrending,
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
    const html = `<section class="tv-detail">`
      + `${backdrop ? `<img class="tv-detail-bg" src="${esc(backdrop)}" alt="">` : ''}`
      + `<div class="tv-detail-shade"></div>`
      + `<div class="tv-detail-content">`
      + `${poster ? `<img class="tv-detail-poster" src="${esc(poster)}" alt="" width="220" height="330">` : ''}`
      + `<div class="tv-detail-info">`
      + `<div class="tv-kicker">${mediaType === 'tv' ? 'Série' : 'Film'}</div>`
      + `<h1 class="tv-detail-title">${esc(itemTitle(item))}</h1>`
      + `<p class="tv-detail-meta">${esc(meta)}</p>`
      + `<p class="tv-detail-overview">${esc(item.overview || '')}</p>`
      + `<div class="tv-actions">`
      + `<button type="button" class="tv-btn tv-btn-primary" data-autofocus data-href="/watch/${mediaType}/${id}">Lecture</button>`
      + `<button type="button" class="tv-btn" data-back>Retour</button>`
      + `</div></div></div></section>`;
    if (setView(seq, html)) focusView();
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

// ─── Lecteur (étape suivante) ─────────────────────────────────────────────────

function renderWatch(seq: number, mediaType: MediaType, id: string): void {
  const html = `<section class="tv-message">`
    + `<div class="tv-kicker">${mediaType === 'tv' ? 'Série' : 'Film'} · ${esc(id)}</div>`
    + `<h1>Lecteur TV</h1>`
    + `<p>La lecture vidéo sera branchée à l'étape suivante.</p>`
    + `<button type="button" class="tv-btn tv-btn-primary" data-autofocus data-back>Retour</button>`
    + `</section>`;
  if (setView(seq, html)) focusView();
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
  const watchMatch = path.match(/^\/watch\/(movie|tv)\/(\d+)$/);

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
    renderWatch(seq, watchMatch[1] as MediaType, watchMatch[2]);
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
