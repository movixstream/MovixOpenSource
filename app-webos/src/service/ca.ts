import * as tls from 'tls';

// Autorités de confiance du Node qui construit l'appli (voir scripts/build.mjs) :
// celles d'un Node de 2018 ne connaissent pas les certificats d'aujourd'hui.
declare const __CA_BUNDLE__: string[];

let context: tls.SecureContext | null = null;

export function caBundle(): string[] | undefined {
  return typeof __CA_BUNDLE__ === 'undefined' ? undefined : __CA_BUNDLE__;
}

/** Un seul contexte TLS : relire 140 certificats à chaque connexion coûte cher sur une télé. */
export function secureContext(): tls.SecureContext {
  // Node 8 n'accepte d'office que la courbe P-256, trop peu pour certains CDN.
  if (!context) context = tls.createSecureContext({ ca: caBundle(), ecdhCurve: 'auto' });
  return context;
}
