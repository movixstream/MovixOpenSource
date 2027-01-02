const LINE_LENGTH = 16;
const MAX_LINES = 5;
/** Au tiers de la case : le bas des cartes porte déjà leur texte sur téléphone. */
const TITLE_Y = 240;

/** Un SVG ne va pas à la ligne tout seul. */
function wrapTitle(title: string): string[] {
  const lines: string[] = [];
  for (const word of title.trim().split(/\s+/)) {
    const last = lines.length - 1;
    if (last >= 0 && lines[last].length + word.length < LINE_LENGTH) lines[last] += ` ${word}`;
    else lines.push(word);
  }
  const shown = lines.slice(0, MAX_LINES);
  if (lines.length > MAX_LINES) shown[MAX_LINES - 1] += '…';
  // Array.from : ne pas couper un emoji en deux, encodeURIComponent lèverait une erreur.
  return shown.map((line) => (line.length > LINE_LENGTH + 2 ? `${Array.from(line).slice(0, LINE_LENGTH).join('')}…` : line));
}

const escapeXml = (text: string): string =>
  text.replace(/\p{Surrogate}/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Affiche absente : le titre est écrit dans la case, comme sur les télés. */
export function posterFallback(title?: string | null): string {
  const lines = wrapTitle(title || 'MOVIX');
  const spans = lines
    .map((line, i) => `<tspan x="50%" y="${TITLE_Y + (i - (lines.length - 1) / 2) * 60}">${escapeXml(line)}</tspan>`)
    .join('');
  return `data:image/svg+xml,${encodeURIComponent(`<svg width="500" height="750" viewBox="0 0 500 750" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#1a1a1a"/><text fill="#d4d4d4" font-size="46" font-weight="600" font-family="sans-serif" text-anchor="middle" dominant-baseline="middle">${spans}</text></svg>`)}`;
}
