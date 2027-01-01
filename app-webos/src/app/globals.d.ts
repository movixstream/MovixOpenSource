declare const __TMDB_KEY__: string;
declare const __VERSION__: string;
declare const __SERVICE_ID__: string;
declare module 'virtual:strings' {
  const all: { [lang: string]: { [key: string]: string } };
  export default all;
}
declare module '*.js';
declare module '*.css';
declare module '*.svg' {
  const url: string;
  export default url;
}
/** Avatars du site : plateformes > séries > [chemin sur le site, nom de la vignette]. */
declare module 'virtual:avatars' {
  const groups: Array<{ name: string; series: Array<{ name: string; avatars: Array<[string, string]> }> }>;
  export default groups;
}

/** Le code repris du site lit ses réglages de construction ici ; la télé n'en utilise que des types. */
interface ImportMeta {
  env: { [name: string]: string | undefined };
}
/** Le site les a ; ici, seuls les types de ses modules sont lus. */
declare module 'axios';
declare module 'i18next' {
  export type TFunction = (key: string, options?: unknown) => string;
}
