import { useEffect, useRef, useState, type RefObject } from 'react';
import type { PotreeViewer } from '@/common/types/potree';
import {
    fetchGeographicPlaces,
    type Lks94Bounds,
    type GeographicPlace,
} from '@/features/Viewer/utils/geographicPlaces';
import { getViewerWorldBounds } from '@/features/Viewer/utils/viewerLabels';

interface UseGeographicPlacesOptions {
    coverageBounds: readonly Lks94Bounds[];
    coverageReady: boolean;
    enabled: boolean;
    sectorId: string;
    viewerRef: RefObject<PotreeViewer | null>;
}

const EMPTY_CANDIDATES: GeographicPlace[] = [];

export function useGeographicPlaces({
    coverageBounds,
    coverageReady,
    enabled,
    sectorId,
    viewerRef,
}: UseGeographicPlacesOptions) {
    const [candidateData, setCandidateData] = useState<{
        key: string;
        values: GeographicPlace[];
    } | null>(null);
    const [failure, setFailure] = useState<{ key: string; error: Error } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const loadedCoverageRef = useRef<string | null>(null);
    const coverageKey = JSON.stringify([sectorId, coverageBounds]);
    const requestKey = `${coverageKey}:${attempt}`;

    useEffect(() => {
        if (!enabled || !coverageReady || loadedCoverageRef.current === coverageKey) return;

        const controller = new AbortController();
        let frameId = 0;

        const loadWhenReady = () => {
            const viewer = viewerRef.current;
            const bounds = viewer ? getViewerWorldBounds(viewer) : null;
            if (!viewer || !bounds || bounds.isEmpty()) {
                frameId = requestAnimationFrame(loadWhenReady);
                return;
            }

            const fallbackBounds: Lks94Bounds = {
                minX: bounds.min.x,
                minY: bounds.min.y,
                maxX: bounds.max.x,
                maxY: bounds.max.y,
            };
            void fetchGeographicPlaces(
                coverageBounds.length > 0 ? coverageBounds : [fallbackBounds],
                controller.signal
            )
                .then((nextCandidates) => {
                    if (controller.signal.aborted) return;
                    frameId = requestAnimationFrame(() => {
                        if (controller.signal.aborted) return;
                        loadedCoverageRef.current = coverageKey;
                        setCandidateData({ key: coverageKey, values: nextCandidates });
                        setFailure(null);
                    });
                })
                .catch((loadError: unknown) => {
                    if (controller.signal.aborted) return;

                    setFailure({
                        key: requestKey,
                        error:
                            loadError instanceof Error ? loadError : new Error('Map labels failed'),
                    });
                });
        };

        loadWhenReady();
        return () => {
            controller.abort();
            cancelAnimationFrame(frameId);
        };
    }, [coverageBounds, coverageKey, coverageReady, enabled, requestKey, viewerRef]);

    const candidates = candidateData?.key === coverageKey ? candidateData.values : EMPTY_CANDIDATES;
    const error = failure?.key === requestKey ? failure.error : null;
    return {
        retry: () => setAttempt((value) => value + 1),
        places: candidates,
        status: error
            ? ('error' as const)
            : candidateData?.key === coverageKey
              ? ('ready' as const)
              : ('loading' as const),
        error: enabled ? error : null,
    };
}
