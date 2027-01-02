/**
 * Un seul nom par genre sur toutes les plateformes : il vient de son identifiant
 * TMDB (`genres.id_*`), pas du texte de TMDB, qui dit « Crime » ou « Familial ».
 * Cas partagés avec les télés : tests/fixtures/genres.json.
 */
import type { AxiosInstance, AxiosResponse } from 'axios';
import type { TFunction } from 'i18next';

const TMDB = 'https://api.themoviedb.org/3/';

interface NamedGenre { id: number; name: string }

/** Nom affiché d'un genre ; un genre absent de la table garde le nom donné. */
export const genreName = (t: TFunction, id: number | string, fallback = ''): string =>
  t(`genres.id_${id}`, { defaultValue: fallback });

/**
 * Renomme les genres des réponses TMDB (fiches et listes de genres). À poser
 * après le cache : il garde la réponse brute, donc changer de langue ou de nom
 * ne laisse pas d'ancien texte.
 */
export const installGenreNames = (instance: AxiosInstance, t: TFunction): void => {
  instance.interceptors.response.use((response: AxiosResponse) => {
    const genres = response.data?.genres;
    if (!Array.isArray(genres) || !instance.getUri(response.config).startsWith(TMDB)) return response;
    return {
      ...response,
      data: { ...response.data, genres: genres.map((genre: NamedGenre) => ({ ...genre, name: genreName(t, genre.id, genre.name) })) },
    };
  });
};
