import React from 'react';

/**
 * Monogramme Vodix ([V] entre ses crochets), repris de `brand/vodix.svg` du
 * dépôt Vodix, en version inverse pour les menus sombres du lecteur.
 */
const VodixMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="10 10 80 80" className={className} aria-hidden="true" focusable="false">
    <path fill="#8B5CF6" d="M12 15L36 15L36 23L20 23L20 31.2L12 31.2ZM12 33.8L20 33.8L20 48.7L12 48.7ZM12 51.3L20 51.3L20 66.2L12 66.2ZM12 68.8L20 68.8L20 77L36 77L36 85L12 85ZM88 15L64 15L64 23L80 23L80 31.2L88 31.2ZM88 33.8L80 33.8L80 48.7L88 48.7ZM88 51.3L80 51.3L80 66.2L88 66.2ZM88 68.8L80 68.8L80 77L64 77L64 85L88 85Z" />
    <path fill="#F4F4F0" d="M45.3 65.28 34.8 34.72H42.95L47.19 48.07Q48.2 51.39 49.14 55.04Q49.67 57.14 50.21 59.35Q50.72 57.14 51.23 55.02Q52.11 51.39 53.08 48.07L57.16 34.72H65.2L54.98 65.28Z" />
  </svg>
);

export default VodixMark;
