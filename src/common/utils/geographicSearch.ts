export function normalizeGeographicName(value: string) {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('lt')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** Match every query token, independent of order, punctuation and Lithuanian accents. */
export function matchesGeographicName(name: string, normalizedQuery: string) {
    const tokens = normalizedQuery.split(' ').filter(Boolean);
    const normalizedName = normalizeGeographicName(name);
    return tokens.length > 0 && tokens.every((token) => normalizedName.includes(token));
}
