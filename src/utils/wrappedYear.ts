/** En janvier, la campagne annuelle reste celle de l'année terminée. */
export function defaultWrappedYear(now = new Date()): number {
    return Math.max(2024, now.getFullYear() - (now.getMonth() === 0 ? 1 : 0));
}
