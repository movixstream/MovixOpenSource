import { createContext, useContext, useState } from 'react';
import type { WrappedFilmSound } from '@/utils/wrappedSound';

/** Commandes de la musique du Wrapped, partagées par toutes ses pages. */
export interface WrappedSoundControls {
    /** Le membre a choisi le son (il peut être muet un instant : page cachée, bande-annonce). */
    enabled: boolean;
    /** Morceau de l'ambiance, pour le crédit du bouton son. */
    music: { title: string; author: string } | null;
    /** Dans un geste : ouvre ou coupe la musique, et garde le choix. */
    toggle: () => void;
    /** Dans un geste : démarre la musique si le membre l'a choisie. */
    unlock: () => void;
    /** Coupe la musique tant qu'une raison au moins le demande (« trailer », « film »). */
    duck: (reason: string, on: boolean) => void;
    /** Attente, en secondes, pour tomber sur le prochain temps après `earliest`. */
    beatDelay: (earliest: number, options?: { bar?: boolean }) => number;
    /**
     * Musique d'un passage du film de fin, prête à partir, avec sa copie pour
     * l'enregistrement ; `null` quand le film doit se jouer en silence. Avec
     * `gesture` (appel dans un clic), elle peut passer par le contexte de la
     * page, volume à zéro, pour un membre qui a coupé le son.
     */
    film: (options: { duration: number; gesture?: boolean }) => Promise<WrappedFilmSound | null>;
}

const SILENT: WrappedSoundControls = {
    enabled: false,
    music: null,
    toggle: () => undefined,
    unlock: () => undefined,
    duck: () => undefined,
    beatDelay: earliest => earliest,
    film: async () => null,
};

export const WrappedSoundContext = createContext<WrappedSoundControls>(SILENT);

export function useWrappedSound(): WrappedSoundControls {
    return useContext(WrappedSoundContext);
}

/** Attente calée sur la musique, figée au montage : une révélation ne bouge plus ensuite. */
export function useWrappedBeatDelay(earliest: number, options?: { bar?: boolean }): number {
    const { beatDelay } = useWrappedSound();
    const [delay] = useState(() => beatDelay(earliest, options));
    return delay;
}
