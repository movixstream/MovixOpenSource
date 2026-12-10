import type { CinemaMotifCatalog } from '@/data/cinemaMotifs';
import type { CinemaMotif } from '@/types/cinemaMotifs';
import giftRed from '@/assets/christmas/motifs/gift-red.svg';
import giftGreen from '@/assets/christmas/motifs/gift-green.svg';
import giftCream from '@/assets/christmas/motifs/gift-cream.svg';
import baubleRed from '@/assets/christmas/motifs/bauble-red.svg';
import baubleGold from '@/assets/christmas/motifs/bauble-gold.svg';
import baubleBlue from '@/assets/christmas/motifs/bauble-blue.svg';
import candyCane from '@/assets/christmas/motifs/candy-cane.svg';
import snowflake from '@/assets/christmas/motifs/snowflake.svg';
import holly from '@/assets/christmas/motifs/holly.svg';
import gingerbread from '@/assets/christmas/motifs/gingerbread.svg';
import bell from '@/assets/christmas/motifs/bell.svg';
import star from '@/assets/christmas/motifs/star.svg';
import starGlow from '@/assets/christmas/motifs/star-glow.svg';

/**
 * Pluie de la popup pub pendant le thème Noël : cadeaux, boules, sucres
 * d'orge, flocons, houx, bonshommes de pain d'épice et clochettes. L'étoile
 * remplace le projecteur : son « faisceau » est une lueur dorée centrée sur
 * elle (même montage que la lanterne d'Halloween). Tous les SVG ont un cadre
 * carré, comme le catalogue cinéma.
 */
const CHRISTMAS_MOTIFS: readonly CinemaMotif[] = [
  { id: 'gift-red', image: giftRed, sizeRange: [24, 31], weight: 4 },
  { id: 'gift-green', image: giftGreen, sizeRange: [24, 31], weight: 3 },
  { id: 'gift-cream', image: giftCream, sizeRange: [23, 30], weight: 2 },
  { id: 'bauble-red', image: baubleRed, sizeRange: [22, 29], weight: 3 },
  { id: 'bauble-gold', image: baubleGold, sizeRange: [22, 29], weight: 3 },
  { id: 'bauble-blue', image: baubleBlue, sizeRange: [21, 27], weight: 2 },
  { id: 'candy-cane', image: candyCane, sizeRange: [24, 31], weight: 4 },
  { id: 'snowflake', image: snowflake, sizeRange: [20, 28], weight: 4 },
  { id: 'holly', image: holly, sizeRange: [24, 30], weight: 2 },
  { id: 'gingerbread', image: gingerbread, sizeRange: [24, 30], weight: 2 },
  { id: 'bell', image: bell, sizeRange: [22, 28], weight: 2 },
  {
    id: 'star', image: star, sizeRange: [26, 32], weight: 2,
    projection: { image: starGlow, origin: [0.5 - 0.9, 0.5], length: 1.8, halfWidth: 0.9 },
  },
];

export const CHRISTMAS_CATALOG: CinemaMotifCatalog = {
  motifs: CHRISTMAS_MOTIFS,
  priority: [
    'gift-red', 'gift-red', 'candy-cane', 'candy-cane', 'snowflake',
    'snowflake', 'bauble-red', 'bauble-gold', 'gift-green', 'star',
  ],
};
