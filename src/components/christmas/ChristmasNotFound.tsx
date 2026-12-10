import '@/styles/christmas-not-found.css';
import { ChristmasBauble } from './ChristmasIcons';
import { ChristmasDeer } from './ChristmasDeer';

/**
 * Page 404 du thème Noël, chargée à la demande (seulement sur la 404 et
 * thème actif) :
 * - une boule suspendue à son fil remplace le « 0 » et se balance ;
 * - un renne perdu, debout dans la neige, regarde d'un côté puis de l'autre,
 *   gratte le sol, et un « ? » lui sort de la tête.
 *
 * Tout bouge par `transform` et `opacity` (christmas-not-found.css) ;
 * `animated` à faux (mode léger, animations coupées) fige la scène.
 */

/** Le « 0 » du 404 : sa case garde la taille du chiffre, la boule pend dedans. */
export const ChristmasNotFoundBauble = ({ animated }: { animated: boolean }) => (
  <span className="christmas-404-bauble" data-animated={animated} aria-hidden="true">
    <span className="christmas-404-bauble-swing">
      <span className="christmas-404-bauble-thread" />
      <ChristmasBauble className="christmas-404-bauble-body" />
    </span>
  </span>
);

export const ChristmasLostReindeer = ({ animated, label }: { animated: boolean; label: string }) => (
  <div className="christmas-lost" data-animated={animated} role="img" aria-label={label}>
    <span className="christmas-lost-snow" />
    <span className="christmas-lost-hop">
      <span className="christmas-lost-turn">
        <ChristmasDeer className="christmas-lost-deer" />
      </span>
    </span>
    {/* Deux bulles : une par côté où regarde le renne (le « ? » ne se retourne pas). */}
    <span className="christmas-lost-bubble christmas-lost-bubble-right" aria-hidden="true">?</span>
    <span className="christmas-lost-bubble christmas-lost-bubble-left" aria-hidden="true">?</span>
  </div>
);
