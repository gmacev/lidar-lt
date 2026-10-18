import { useEffect, useState, type RefObject } from 'react';
import type { PotreeViewer } from '@/common/types/potree';
import { parseCoordinateInput, wgs84ToLks94 } from '@/common/utils/coordinates';
import { matchesGeographicName, normalizeGeographicName } from '@/common/utils/geographicSearch';
import { useGeographicPlaces } from './useGeographicPlaces';
import { createMapLabels } from '../utils/mapLabels';
import type { Lks94Bounds, GeographicPlace } from '../utils/geographicPlaces';
import type { ViewerLabel } from '../utils/viewerLabels';

interface SectorSearchOptions {
    sectorId: string;
    coverageBounds: readonly Lks94Bounds[];
    coverageReady: boolean;
    mapLabelsEnabled: boolean;
    language: string;
    viewerRef: RefObject<PotreeViewer | null>;
    onNavigate: (position: readonly [number, number]) => void;
    coordinateTargetLabel: string;
}

export function useSectorSearch({
    mapLabelsEnabled,
    onNavigate,
    coordinateTargetLabel,
    language,
    ...options
}: SectorSearchOptions) {
    // ViewerPage is keyed by sector, so searches reset with sector navigation.
    const [state, setState] = useState({
        query: '',
        selectedId: '',
        coordinateTarget: false,
    });
    const query = state.query;
    useEffect(() => {
        if (!query) return;
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            // Inputs own their Escape behavior; don't clear search while editing another tool.
            if (
                event.target instanceof Element &&
                event.target.closest('input, textarea, select, [contenteditable]')
            )
                return;
            setState({ query: '', selectedId: '', coordinateTarget: false });
        };
        window.addEventListener('keydown', handleEscape);
        return () => window.removeEventListener('keydown', handleEscape);
    }, [query]);
    const parsed = parseCoordinateInput(query);
    const coordinates = parsed ? (parsed.type === 'lks94' ? parsed : wgs84ToLks94(parsed)) : null;
    const normalizedQuery = normalizeGeographicName(query);
    const isPlaceSearch = !coordinates && normalizedQuery.length >= 2;
    const map = useGeographicPlaces({ ...options, enabled: mapLabelsEnabled || isPlaceSearch });
    const matches = isPlaceSearch
        ? map.places
              .filter((candidate) =>
                  matchesGeographicName(candidate.names.default, normalizedQuery)
              )
              .sort(
                  (a, b) =>
                      Number(normalizeGeographicName(b.names.default) === normalizedQuery) -
                          Number(normalizeGeographicName(a.names.default) === normalizedQuery) ||
                      a.names.default.localeCompare(b.names.default, 'lt') ||
                      a.id.localeCompare(b.id)
              )
        : [];

    const setQuery = (value: string) =>
        setState({
            query: value,
            selectedId: '',
            coordinateTarget: false,
        });
    const select = (candidate: GeographicPlace) => {
        setState({
            query,
            selectedId: candidate.id,
            coordinateTarget: false,
        });
        onNavigate(candidate.position);
    };
    const goToCoordinates = () => {
        if (!coordinates) return;
        setState({ query, selectedId: '', coordinateTarget: true });
        onNavigate([coordinates.x, coordinates.y]);
    };
    const searchLabels: ViewerLabel[] = matches.map((candidate) => ({
        id: candidate.id,
        source: 'search',
        text: candidate.names.default,
        position: candidate.position,
        priority: candidate.id === state.selectedId ? 10000 : 5000,
        emphasis: candidate.id === state.selectedId ? 'primary' : 'secondary',
        tone: 'accent',
        onActivate: () => select(candidate),
    }));
    if (coordinates && state.coordinateTarget) {
        searchLabels.push({
            id: 'coordinates',
            source: 'search',
            text: coordinateTargetLabel,
            position: [coordinates.x, coordinates.y],
            priority: 10000,
            kind: 'marker',
        });
    }
    const matchedIds = new Set(matches.map((candidate) => candidate.id));

    return {
        query,
        setQuery,
        matches,
        coordinates,
        select,
        goToCoordinates,
        isPlaceSearch,
        status: map.status,
        retry: map.retry,
        mapLabelError: mapLabelsEnabled ? map.error : null,
        showAttribution: mapLabelsEnabled || matches.length > 0,
        labels: [
            ...(mapLabelsEnabled ? createMapLabels(map.places, language) : []).filter(
                (label) => !matchedIds.has(label.id)
            ),
            ...searchLabels,
        ],
    };
}

export type SectorSearchModel = ReturnType<typeof useSectorSearch>;
