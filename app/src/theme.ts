/** Couleurs et arrondis de l'appli, repris de la page de style de Movix. */
export const COLORS = {
  background: '#0a0a0a',
  window: '#1f1f1f',
  surface: 'rgba(255, 255, 255, 0.05)',
  border: 'rgba(255, 255, 255, 0.1)',
  fill: 'rgba(255, 255, 255, 0.1)',
  fillPressed: 'rgba(255, 255, 255, 0.2)',
  red: '#dc2626',
  redPressed: '#b91c1c',
  text: '#ffffff',
  textSoft: '#d1d5db',
  textMuted: '#9ca3af',
  error: '#f87171',
  warning: '#fbbf24',
  success: '#4ade80',
} as const;

export const RADIUS = { button: 14, smallButton: 10, card: 12, window: 16 } as const;
