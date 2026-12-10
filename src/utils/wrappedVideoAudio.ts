/**
 * Décode une musique sans contexte audio actif ni geste : un contexte hors
 * ligne suffit. Pas de cache ici : une boucle décodée pèse 25 à 33 Mo, seul
 * celui qui la joue la garde.
 */
export async function decodeWrappedAudio(url: string, signal?: AbortSignal): Promise<AudioBuffer> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('Music unavailable');
    const decoder = new OfflineAudioContext(2, 1, 48000);
    return decoder.decodeAudioData(await response.arrayBuffer());
}
