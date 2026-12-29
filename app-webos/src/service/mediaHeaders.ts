import { URL } from 'url';
import { Headers, getHeader, hostnameOf, removeHeader, setHeader } from './util';

/**
 * En-têtes de lecture par hôte, appliqués à chaque requête (page embed,
 * manifeste, segments, clés). Port de `MediaHeaders.kt` ; garder les deux en
 * phase, les hébergeurs changent leurs règles souvent.
 */
export const SIGNED_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const SEC_CH_UA = '"Chromium";v="142", "Not=A?Brand";v="24", "Google Chrome";v="142"';
export const ACCEPT_LANGUAGE = 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7';
export const CHROME_ACCEPT_ENCODING = 'gzip, deflate, br, zstd';
/** Identité de l'extraction Lulu/Veev/Vidara : leur jeton y est lié. */
const EXTRACTION_USER_AGENT = 'Mozilla/5.0 Chrome/143.0.0.0';
const MEDIA_PATH = /\.(?:m3u8|mpd|mp4|m4v|m4s|ts|aac|m4a|vtt|srt|key)$/i;
const CLIENT_HINTS = ['Sec-Ch-Ua', 'Sec-Ch-Ua-Mobile', 'Sec-Ch-Ua-Platform'];

// Un suffixe qui commence par un point ne vaut que pour les sous-domaines.
const PROVIDER_ORIGINS: Array<[string[], string]> = [
  [
    ['lulustream.com', 'luluvdo.com', 'luluvdoo.com', 'luluvid.com', 'lulu.st', 'streamhihi.com', 'cdn1.site', 'd00ds.site', '732eg54de642sa.sbs', '.tnmr.org'],
    'https://lulustream.com',
  ],
  [['veev.to', 'veev.pro', 'poophq.com', 'doods.to', '.veevcdn.co'], 'https://veev.to'],
  [['vidara.to', 'vidara.so', '.s1q2105.com', '.97bf1.com'], 'https://vidara.to'],
];

function matchesHost(host: string, suffix: string): boolean {
  return suffix.charAt(0) === '.' ? host.endsWith(suffix) : host === suffix || host.endsWith(`.${suffix}`);
}

export function applyMediaHeaders(url: string, input: Headers): Headers {
  const headers: Headers = { ...input };
  const host = hostnameOf(url);
  if (!host) return headers;
  const isFsvid = matchesHost(host, 'fsvid.lol');
  const isVidzy = matchesHost(host, 'vidzy.org') || matchesHost(host, 'vidzy.cc');
  const provider = PROVIDER_ORIGINS.filter(([hosts]) => hosts.some((s) => matchesHost(host, s)))[0];
  if (!isFsvid && !isVidzy && !provider) return headers;

  if (isFsvid) {
    const origin = host === 'fsvid.lol' ? 'https://fs13.lol' : 'https://fsvid.lol';
    setHeader(headers, 'Origin', origin);
    setHeader(headers, 'Referer', `${origin}/`);
  } else if (isVidzy) {
    if (getHeader(headers, 'Referer') === undefined) headers.Referer = 'https://vidzy.org/';
  } else {
    setHeader(headers, 'Origin', provider[1]);
    setHeader(headers, 'Referer', `${provider[1]}/`);
  }
  setHeader(headers, 'Accept-Language', ACCEPT_LANGUAGE);
  if (provider && !isFsvid && !isVidzy) {
    setHeader(headers, 'User-Agent', EXTRACTION_USER_AGENT);
    for (const hint of CLIENT_HINTS) {
      const v = getHeader(headers, hint);
      if (v) setHeader(headers, hint, v);
      else removeHeader(headers, hint);
    }
  } else {
    setHeader(headers, 'Sec-Ch-Ua', SEC_CH_UA);
    setHeader(headers, 'Sec-Ch-Ua-Mobile', '?0');
    setHeader(headers, 'Sec-Ch-Ua-Platform', '"Windows"');
    setHeader(headers, 'User-Agent', SIGNED_USER_AGENT);
    if (MEDIA_PATH.test(url.split('#')[0].split('?')[0])) setHeader(headers, 'Accept-Encoding', CHROME_ACCEPT_ENCODING);
  }
  setHeader(headers, 'Sec-Fetch-Site', 'cross-site');
  setHeader(headers, 'Sec-Fetch-Mode', 'cors');
  setHeader(headers, 'Sec-Fetch-Dest', 'empty');
  return headers;
}

// ---------- jeton de lecture de Vidzy (`VidzyHls.kt`) ----------

const VIDZY_HOST = /(?:^|\.)vidzy\.(?:org|cc)$/i;

function vidzyParams(url: string): string[] | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch (e) {
    return null;
  }
  if (u.protocol !== 'https:' || !VIDZY_HOST.test(u.hostname) || !u.pathname.startsWith('/hls/')) return null;
  return u.search.replace(/^\?/, '').split('&').filter(Boolean);
}

/** [url] avec le jeton `s`/`e` de [masterUrl] ; inchangée hors de Vidzy ou si elle en a déjà un. */
export function signVidzy(url: string, masterUrl: string): string {
  const master = vidzyParams(masterUrl);
  if (!master) return url;
  const signature = master.filter((p) => p.startsWith('s='))[0];
  const expires = master.filter((p) => p.startsWith('e='))[0];
  const own = vidzyParams(url);
  if (!signature || !expires || !own || own.some((p) => p.startsWith('s='))) return url;
  return `${url}${own.length ? '&' : '?'}${signature}&${expires}`;
}

// ---------- identité de vrai Chrome (`BrowserImpersonation.kt`) ----------

export const CHROME_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';
const CHROME_SEC_CH_UA = '"Chromium";v="152", "Not?A_Brand";v="24", "Google Chrome";v="152"';
const PLAYER_ORIGINS = ['fsvid.lol', 'vidzy.cc', 'vidzy.org'];

function playerDomain(host: string): string | null {
  return PLAYER_ORIGINS.filter((d) => matchesHost(host, d))[0] || null;
}

/** Hôtes dont le CDN exige la signature TLS d'un Chrome récent. */
export function needsChromeTls(url: string): boolean {
  const host = hostnameOf(url);
  return !!host && playerDomain(host) !== null;
}

/** En-têtes du lecteur HLS de Chrome sur ces hôtes, dans son ordre. */
export function chromeXhrHeaders(url: string, input: Headers): Headers {
  const host = hostnameOf(url) || '';
  const domain = playerDomain(host);
  const origin = domain ? `https://${domain}` : getHeader(input, 'Origin');
  const out: Headers = {
    'sec-ch-ua-platform': '"Windows"',
    'user-agent': CHROME_USER_AGENT,
    'sec-ch-ua': CHROME_SEC_CH_UA,
    'sec-ch-ua-mobile': '?0',
    accept: '*/*',
  };
  if (origin && origin !== `https://${host}`) out.origin = origin;
  out['sec-fetch-site'] = !origin ? 'cross-site' : origin === `https://${host}` ? 'same-origin' : domain ? 'same-site' : 'cross-site';
  out['sec-fetch-mode'] = 'cors';
  out['sec-fetch-dest'] = 'empty';
  if (origin) out.referer = `${origin}/`;
  out['accept-encoding'] = CHROME_ACCEPT_ENCODING;
  out['accept-language'] = getHeader(input, 'Accept-Language') || ACCEPT_LANGUAGE;
  const cookie = getHeader(input, 'Cookie');
  if (cookie) out.cookie = cookie;
  const range = getHeader(input, 'Range');
  if (range) out.range = range;
  out.priority = 'u=1, i';
  return out;
}
