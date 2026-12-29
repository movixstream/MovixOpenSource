import groups from 'virtual:avatars';
import { useState } from 'preact/hooks';
import { siteNow } from '../lib/service';
import { Age, bgImage } from './parts';

/** Avatars du site : leurs vignettes sont dans l'appli, les autres images viennent du site. */
export { groups };
const COLORS = ['#dc2626', '#2563eb', '#16a34a', '#9333ea', '#ea580c', '#db2777', '#0891b2'];
let thumbs: { [path: string]: string } | null = null;
export const thumb = (hash: string) => `avatars/${hash}.webp`;

function source(avatar: string | null): string {
  if (!avatar) return '';
  if (!thumbs) {
    thumbs = {};
    groups.forEach((g) => g.series.forEach((s) => s.avatars.forEach(([path, hash]) => (thumbs![path] = hash))));
  }
  const at = avatar.indexOf('/avatars/');
  const hash = at >= 0 && thumbs[avatar.slice(at)];
  if (hash) return thumb(hash);
  if (/^https?:/.test(avatar)) return avatar;
  return siteNow() ? `https://${siteNow()}${encodeURI(avatar)}` : '';
}
/** Rang de l'avatar dans le catalogue : plateforme, série. */
export function locate(avatar: string | null): [number, number] {
  for (let g = 0; g < groups.length; g++) {
    const s = groups[g].series.findIndex((x) => x.avatars.some(([path]) => path === avatar));
    if (s >= 0) return [g, s];
  }
  return [0, 0];
}

const tint = (id: string) => COLORS[Math.abs(id.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0)) % COLORS.length];
/** Visage rond : l'image, ou les initiales sur une couleur tirée de l'identifiant. */
export function Face({ id, name, avatar, children }: { id: string; name: string; avatar: string | null; children?: any }) {
  const [broken, setBroken] = useState('');
  const src = source(avatar);
  const initials = name.split(' ').map((w) => w.charAt(0).toUpperCase()).slice(0, 2).join('') || '?';
  return (
    <div class="face" style={{ background: tint(id) }}>
      {initials}
      {src && src !== broken && <img src={src} onError={() => setBroken(src)} />}
      {children}
    </div>
  );
}
export const AgeMark = ({ n }: { n: number }) => (n > 0 ? <Age n={n} /> : null);
export const Tile = ({ hash }: { hash: string }) => <div style={bgImage(thumb(hash))} />;
