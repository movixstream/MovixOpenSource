// Nos vidéos Vodix dans le radar de l'écran de chargement : en tête du groupe
// « Movix », avec leur langue.
//
// Elles s'affichent dès que le Main API les annonce, en « vérification » (le
// navigateur résout le défi de Vodix), puis passent à « prêtes » une à une,
// à l'échange de leur manifeste. Sans ça, elles n'arrivaient qu'une fois
// toutes ouvertes, après les réponses des autres sites.

import type { VodixListed, VodixLoadHooks } from '@/services/vodixService';
import type { RadarLinkInput, RadarPlayerState, SourceRadar } from './sourceRadar';

// Clé de radar d'une vidéo : son code, connu avant l'adresse du manifeste.
const radarUrl = (code: string) => `vodix://video/${code}`;

export interface VodixRadarTrack {
  /** À passer à `loadVodixSources`. */
  hooks: VodixLoadHooks;
  /** Lignes Vodix connues, à remettre après un `reset` du radar. */
  links: () => RadarLinkInput[];
  /** Tenue quand le Main API a dit ce que Vodix a (même rien). Jamais si le chargement est annulé. */
  listed: Promise<void>;
}

export function trackVodixOnRadar(radar: SourceRadar): VodixRadarTrack {
  let videos: { source: VodixListed; state: RadarPlayerState }[] = [];
  let announce: () => void = () => {};
  const listed = new Promise<void>((resolve) => { announce = resolve; });
  const links = (): RadarLinkInput[] => videos.map(({ source, state }) => ({
    url: radarUrl(source.code),
    host: source.label || 'Vodix',
    language: source.language || null,
    state,
    first: true,
  }));
  return {
    listed,
    links,
    hooks: {
      onListed(sources) {
        videos = sources.map((source) => ({ source, state: 'verifying' }));
        radar.addLinks('movix', links());
        announce();
      },
      onOpened(code) {
        videos = videos.map((video) => (video.source.code === code ? { ...video, state: 'ready' } : video));
        radar.setState(radarUrl(code), 'ready');
      },
      onFailed(code) {
        videos = videos.filter((video) => video.source.code !== code);
        radar.drop(radarUrl(code));
      },
    },
  };
}
