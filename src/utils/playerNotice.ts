import { toast } from 'sonner';

/** Message du lecteur : en haut à gauche, sous le titre, pendant 4 s, comme sur les télés. */
export const playerNotice = (text: string) =>
  toast(text, { id: 'player-notice', position: 'top-left', duration: 4000, className: 'mt-40' });
