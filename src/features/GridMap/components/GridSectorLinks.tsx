import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import { useMap } from '@vis.gl/react-maplibre';
import { useTranslation } from 'react-i18next';
import { LngLatBounds, MercatorCoordinate, type Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureCollection, Polygon, Position } from 'geojson';

interface GridSectorProperties {
    id: string;
    name: string | null;
}

export type GridSectorCollection = FeatureCollection<Polygon, GridSectorProperties>;

interface GridSectorLinksProps {
    data: GridSectorCollection;
}

// Keep SVG coordinates local to Lithuania and precise at the maximum map zoom.
const MERCATOR_ORIGIN = MercatorCoordinate.fromLngLat([24, 55]);
const SVG_WORLD_SIZE = 2 ** 20;
const REFERENCE_STEP = 8192;
const X_REFERENCE = new MercatorCoordinate(
    MERCATOR_ORIGIN.x + REFERENCE_STEP / SVG_WORLD_SIZE,
    MERCATOR_ORIGIN.y
).toLngLat();
const Y_REFERENCE = new MercatorCoordinate(
    MERCATOR_ORIGIN.x,
    MERCATOR_ORIGIN.y + REFERENCE_STEP / SVG_WORLD_SIZE
).toLngLat();
const ORIGIN_REFERENCE = MERCATOR_ORIGIN.toLngLat();

function projectRing(
    ring: Position[],
    project: (coordinates: [number, number]) => { x: number; y: number }
) {
    const commands = ring.flatMap((position, index) => {
        const longitude = position[0];
        const latitude = position[1];
        if (longitude === undefined || latitude === undefined) return [];

        const point = project([longitude, latitude]);
        return [`${index === 0 ? 'M' : 'L'}${point.x.toFixed(3)} ${point.y.toFixed(3)}`];
    });

    return commands.length >= 3 ? `${commands.join(' ')} Z` : '';
}

function projectPolygon(rings: Position[][], project: Parameters<typeof projectRing>[1]) {
    return rings
        .map((ring) => projectRing(ring, project))
        .filter(Boolean)
        .join(' ');
}

function prepareSectors(data: GridSectorCollection) {
    return data.features.map(({ geometry: { coordinates }, properties }) => {
        const bounds = new LngLatBounds();
        const path = projectPolygon(coordinates, (position) => {
            bounds.extend(position);
            const point = MercatorCoordinate.fromLngLat(position);
            return {
                x: (point.x - MERCATOR_ORIGIN.x) * SVG_WORLD_SIZE,
                y: (point.y - MERCATOR_ORIGIN.y) * SVG_WORLD_SIZE,
            };
        });

        return { ...properties, coordinates, bounds, path };
    });
}

function getFlatMapTransform(map: MapLibreMap) {
    const origin = map.project(ORIGIN_REFERENCE);
    const x = map.project(X_REFERENCE).sub(origin).div(REFERENCE_STEP);
    const y = map.project(Y_REFERENCE).sub(origin).div(REFERENCE_STEP);
    return `matrix(${x.x} ${x.y} ${y.x} ${y.y} ${origin.x} ${origin.y})`;
}

function SectorLinks({ sectors }: { sectors: ReturnType<typeof prepareSectors> }) {
    const { t } = useTranslation();

    return sectors.map(({ id, name, path }) => {
        const cellId = id.replaceAll('/', '_');
        return (
            <Link
                key={id}
                to="/viewer/$cellId"
                params={{ cellId }}
                search={{ sectorName: name ?? undefined }}
                preload={false}
                draggable={false}
                data-sector-id={cellId}
                aria-label={t('grid.openSector', { name: name ?? t('grid.unknownSector'), id })}
                style={{ cursor: 'pointer' }}
            >
                <path
                    d={path}
                    fill="transparent"
                    fillRule="evenodd"
                    style={{ pointerEvents: 'fill' }}
                />
            </Link>
        );
    });
}

/**
 * Provides genuine browser links for WebGL-rendered sectors.
 *
 * The SVG is portaled into MapLibre's canvas container so pointer gestures still
 * bubble through MapLibre's supported interaction surface. At rest, a single
 * transform aligns the cached Mercator paths with the flat map.
 */
export function GridSectorLinks({ data }: GridSectorLinksProps) {
    const { current: mapRef } = useMap();
    const map = mapRef?.getMap();
    const svgRef = useRef<SVGSVGElement>(null);
    const groupRef = useRef<SVGGElement>(null);
    const usesScreenPaths = useRef(false);
    const sectors = prepareSectors(data);

    useLayoutEffect(() => {
        const svg = svgRef.current;
        const group = groupRef.current;
        if (!map || !svg || !group) return;

        const restoreFlatPaths = () => {
            if (!usesScreenPaths.current) return;

            group.querySelectorAll('path').forEach((path, index) => {
                path.setAttribute('d', sectors[index].path);
            });
            usesScreenPaths.current = false;
        };
        const hideOverlay = () => {
            svg.style.visibility = 'hidden';
        };
        const updateOverlay = () => {
            if (map.isMoving()) {
                hideOverlay();
                return;
            }

            if (map.getPitch() === 0) {
                restoreFlatPaths();
                group.setAttribute('transform', getFlatMapTransform(map));
            } else {
                // Perspective requires screen-space paths. Keep the anchors and
                // reproject geometry only for sectors that can be on screen.
                group.removeAttribute('transform');
                usesScreenPaths.current = true;
                const bounds = map.getBounds();
                group.querySelectorAll('path').forEach((path, index) => {
                    const sector = sectors[index];
                    const nextPath = bounds.intersects(sector.bounds)
                        ? projectPolygon(sector.coordinates, (position) => map.project(position))
                        : '';
                    if (path.getAttribute('d') !== nextPath) path.setAttribute('d', nextPath);
                });
            }

            svg.style.visibility = 'visible';
        };

        map.on('movestart', hideOverlay);
        map.on('moveend', updateOverlay);
        map.on('resize', updateOverlay);
        map.on('load', updateOverlay);
        updateOverlay();

        return () => {
            map.off('movestart', hideOverlay);
            map.off('moveend', updateOverlay);
            map.off('resize', updateOverlay);
            map.off('load', updateOverlay);
        };
    }, [map, sectors]);

    useLayoutEffect(() => {
        const svg = svgRef.current;
        if (!svg) return;

        // react-maplibre registers a MapLibre contextmenu listener even when the
        // corresponding React prop is absent. MapLibre then prevents the native
        // menu for the whole canvas container. Keep genuine link context menus
        // inside the link layer instead of letting that event reach MapLibre.
        const preserveNativeLinkMenu = (event: MouseEvent) => {
            if (event.target instanceof Element && event.target.closest('[data-sector-id]')) {
                event.stopPropagation();
            }
        };

        svg.addEventListener('contextmenu', preserveNativeLinkMenu);
        return () => svg.removeEventListener('contextmenu', preserveNativeLinkMenu);
    }, [map]);

    if (!map) return null;

    const canvasContainer = map.getCanvasContainer();

    return createPortal(
        <svg
            ref={svgRef}
            data-testid="grid-sector-links"
            width="100%"
            height="100%"
            style={{
                position: 'absolute',
                inset: 0,
                zIndex: 1,
                pointerEvents: 'none',
            }}
        >
            <g ref={groupRef}>
                <SectorLinks sectors={sectors} />
            </g>
        </svg>,
        canvasContainer
    );
}
