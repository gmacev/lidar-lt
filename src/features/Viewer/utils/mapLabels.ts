import { deduplicateMapLabels, type GeographicPlace } from './geographicPlaces';
import type { ViewerLabel } from './viewerLabels';

function getLocalizedName(candidate: GeographicPlace, language: string) {
    return language.startsWith('lt')
        ? (candidate.names.lt ?? candidate.names.default)
        : (candidate.names.en ?? candidate.names.latin ?? candidate.names.default);
}

function getLabelEmphasis(category: GeographicPlace['category']): ViewerLabel['emphasis'] {
    if (category === 'city' || category === 'town') return 'primary';
    if (
        category === 'village' ||
        category === 'hamlet' ||
        category === 'dwelling' ||
        category === 'island' ||
        category === 'water' ||
        category === 'river' ||
        category === 'stream' ||
        category === 'canal'
    ) {
        return 'secondary';
    }
    return 'tertiary';
}

export function createMapLabels(candidates: GeographicPlace[], language: string): ViewerLabel[] {
    return deduplicateMapLabels(
        candidates.filter((candidate) => candidate.category !== 'other')
    ).map((candidate) => ({
        id: candidate.id,
        source: 'map',
        text: getLocalizedName(candidate, language),
        position: candidate.position,
        priority: candidate.priority,
        emphasis: getLabelEmphasis(candidate.category),
        tone: ['water', 'river', 'stream', 'canal'].includes(candidate.category)
            ? 'water'
            : 'neutral',
    }));
}
