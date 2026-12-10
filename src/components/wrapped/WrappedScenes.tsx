import type { WrappedData } from '@/services/wrappedService';
import type { WrappedScene, WrappedThemeId } from '@/types/wrapped';
import WrappedIntro from './WrappedIntro';
import WrappedPodium from './WrappedPodium';
import WrappedRoom from './WrappedRoom';
import WrappedTime from './WrappedTime';
import WrappedVideoclub from './WrappedVideoclub';
import WrappedFacade from './WrappedFacade';
import WrappedFilmStrip from './WrappedFilmStrip';
import WrappedCurtains from './WrappedCurtains';
import WrappedTrack from './WrappedTrack';
import WrappedReview from './WrappedReview';
import WrappedStatuette from './WrappedStatuette';

/** Aiguillage du récit : une page, un composant. Chaque page est un lieu, plein cadre. */
export default function WrappedScenes({ scene, beat = 0, data, onStart, onNext, onPrevious, onExplore, picked, onPick, assembleQuiz = false, theme, suspended = false, introCountdown = 0, introGate = false, onBegin, onLit, profileName = null }: {
    scene: WrappedScene;
    /** Temps fort de la page, pour celles qui en ont plusieurs (« Ton temps »). */
    beat?: number;
    data: WrappedData;
    onStart: () => void;
    onNext: () => void;
    onPrevious?: () => void;
    onExplore: (active: boolean) => void;
    picked: string | null;
    onPick: (key: string) => void;
    assembleQuiz?: boolean;
    /** Ambiance du membre : choisit la salle 3D. */
    theme?: WrappedThemeId | null;
    /** Récit suspendu (doigt posé, onglet caché, partage) : la course se met en pause. */
    suspended?: boolean;
    /** Ouverture : attente (s) avant l'amorce du film, ou `null` pour arriver dans la salle déjà éclairée. */
    introCountdown?: number | null;
    /** Ouverture du Wrapped : l'amorce attend « Commencer ». */
    introGate?: boolean;
    /** « Commencer » touché sur l'écran d'attente de l'ouverture. */
    onBegin?: () => void;
    /** Après « Commencer », la salle de l'ouverture vient de s'éclairer. */
    onLit?: () => void;
    /** Pseudo du profil : il signe la critique et se grave sur le socle de la statuette. */
    profileName?: string | null;
}) {
    const top = data.topContent[0];

    if (scene === 'intro') return <WrappedIntro data={data} countdown={introCountdown} gate={introGate} theme={theme} onBegin={onBegin} onLit={onLit} onStart={onStart} />;
    if (scene === 'time') return <WrappedTime data={data} beat={beat} />;
    if (scene === 'genres') return <WrappedVideoclub data={data} onExplore={onExplore} onNext={onNext} onPrevious={onPrevious} />;
    if (scene === 'rhythm') return <WrappedFacade data={data} onExplore={onExplore} />;
    if (scene === 'eras') return <WrappedFilmStrip data={data} mode="eras" onExplore={onExplore} onNext={onNext} onPrevious={onPrevious} />;
    if (scene === 'timeline') return <WrappedFilmStrip data={data} mode="months" onExplore={onExplore} onNext={onNext} onPrevious={onPrevious} />;
    if (scene === 'community' && data.community) return <WrappedReview data={data} community={data.community} onExplore={onExplore} profileName={profileName} />;
    if (scene === 'quiz') return <WrappedCurtains data={data} picked={picked} onPick={onPick} onNext={onNext} assemble={assembleQuiz} />;
    if (scene === 'awards') return <WrappedPodium data={data} onExplore={onExplore} />;
    if (scene === 'top-five' && top) return <WrappedPodium data={data} onExplore={onExplore} />;
    if (scene === 'room' && top) return <WrappedRoom data={data} theme={theme} onExplore={onExplore} onNext={onNext} onPrevious={onPrevious} />;
    if (scene === 'race') return <WrappedTrack data={data} onExplore={onExplore} theme={theme} suspended={suspended} />;
    if (scene === 'persona') return <WrappedStatuette data={data} onExplore={onExplore} profileName={profileName} />;
    return null;
}
