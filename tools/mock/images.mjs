// Images du catalogue inventé : un dégradé dont la teinte vient de la clé, et
// le titre au centre. Une image inconnue (chemin TMDB écrit en dur dans le code)
// reçoit un fond gris plutôt qu'une erreur, pour ne jamais afficher d'icône cassée.
import { imageLabel } from './catalog.mjs';

const SIZES = {
  poster: { width: 500, height: 750, fontSize: 44, lineLength: 16 },
  profile: { width: 500, height: 750, fontSize: 44, lineLength: 16 },
  backdrop: { width: 1280, height: 720, fontSize: 64, lineLength: 28 },
  still: { width: 1280, height: 720, fontSize: 64, lineLength: 28 },
};

const XML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

export function escapeXml(text) {
  return String(text).replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
}

function hue(key) {
  let hash = 0x811c9dc5;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return (hash >>> 0) % 360;
}

function wrap(text, lineLength) {
  const lines = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last && `${last} ${word}`.length <= lineLength) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

export function renderImage(file) {
  const match = /^\/?(poster|backdrop|profile|still)-([a-z0-9]+)\.svg$/.exec(file);
  const label = match && imageLabel(match[2]);
  const { width, height, fontSize, lineLength } = SIZES[label ? match[1] : 'poster'];
  const h = label ? hue(match[2]) : 0;
  const [top, bottom] = label
    ? [`hsl(${h}, 55%, 38%)`, `hsl(${(h + 40) % 360}, 60%, 14%)`]
    : ['#3f3f46', '#18181b'];
  const text = label || 'Movix';
  const lines = wrap(text, lineLength);
  const lineHeight = fontSize * 1.2;
  const firstY = height / 2 - ((lines.length - 1) * lineHeight) / 2;
  const tspans = lines
    .map((line, i) => `<tspan x="${width / 2}" y="${firstY + i * lineHeight}">${escapeXml(line)}</tspan>`)
    .join('');
  const body =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<title>${escapeXml(text)}</title><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>` +
    `<rect width="${width}" height="${height}" fill="url(#g)"/>` +
    `<text fill="#fff" font-family="system-ui, -apple-system, sans-serif" font-size="${fontSize}" ` +
    `font-weight="700" text-anchor="middle" dominant-baseline="middle">${tspans}</text></svg>`;
  return { contentType: 'image/svg+xml', body };
}
