import { useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useRouter } from '@tanstack/react-router';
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
const OVERVIEW_LINK_ZOOM = 8;
const LINK_VIEWPORT_BUFFER = 0.2;
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

function getLinkViewport(map: MapLibreMap, current: LngLatBounds | null) {
    if (map.getZoom() < OVERVIEW_LINK_ZOOM) return null;

    const bounds = map.getBounds();
    const width = bounds.getEast() - bounds.getWest();
    const height = bounds.getNorth() - bounds.getSouth();
    const maxRetainedScale = 1 + 4 * LINK_VIEWPORT_BUFFER;
    if (
        current?.contains(bounds.getSouthWest()) &&
        current.contains(bounds.getNorthEast()) &&
        current.getEast() - current.getWest() <= width * maxRetainedScale &&
        current.getNorth() - current.getSouth() <= height * maxRetainedScale
    ) {
        return current;
    }

    const x = width * LINK_VIEWPORT_BUFFER;
    const y = height * LINK_VIEWPORT_BUFFER;
    return new LngLatBounds(
        [bounds.getWest() - x, bounds.getSouth() - y],
        [bounds.getEast() + x, bounds.getNorth() + y]
    );
}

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

function prepareSectors(data: GridSectorCollection, router: ReturnType<typeof useRouter>) {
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

        const cellId = properties.id.replaceAll('/', '_');
        const location = router.buildLocation({
            to: '/viewer/$cellId',
            params: { cellId },
            search: { sectorName: properties.name ?? undefined },
        });
        return { ...properties, cellId, coordinates, bounds, path, href: location.publicHref };
    });
}

function getFlatMapTransform(map: MapLibreMap) {
    const origin = map.project(ORIGIN_REFERENCE);
    const x = map.project(X_REFERENCE).sub(origin).div(REFERENCE_STEP);
    const y = map.project(Y_REFERENCE).sub(origin).div(REFERENCE_STEP);
    return `matrix(${x.x} ${x.y} ${y.x} ${y.y} ${origin.x} ${origin.y})`;
}

function createSectorElement(sector: ReturnType<typeof prepareSectors>[number]) {
    const { cellId, href } = sector;
    const link = document.createElementNS(SVG_NAMESPACE, 'a');
    link.setAttribute('href', href);
    link.setAttribute('draggable', 'false');
    link.setAttribute('data-sector-id', cellId);
    link.style.cursor = 'pointer';

    const path = document.createElementNS(SVG_NAMESPACE, 'path');
    path.setAttribute('d', sector.path);
    path.setAttribute('fill', 'transparent');
    path.setAttribute('fill-rule', 'evenodd');
    path.style.pointerEvents = 'fill';
    link.append(path);

    return { sector, link, path };
}

/**
 * Provides genuine browser links for WebGL-rendered sectors.
 *
 * The SVG is portaled into MapLibre's canvas container so pointer gestures still
 * bubble through MapLibre's supported interaction surface. At rest, a single
 * transform aligns the cached Mercator paths with the flat map.
 */
export function GridSectorLinks({ data }: GridSectorLinksProps) {
    const { t } = useTranslation();
    const router = useRouter();
    const navigate = useNavigate();
    const { current: mapRef } = useMap();
    const map = mapRef?.getMap();
    const svgRef = useRef<SVGSVGElement>(null);
    const groupRef = useRef<SVGGElement>(null);
    const linksRef = useRef<ReturnType<typeof createSectorElement>[]>([]);

    // Leave auxiliary and modified clicks to the browser. Ordinary clicks use
    // one router handler for the overlay, so each anchor stays a plain SVG link.
    const handleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.altKey ||
            event.ctrlKey ||
            event.shiftKey ||
            !(event.target instanceof Element)
        ) {
            return;
        }

        const cellId = event.target.closest('[data-sector-id]')?.getAttribute('data-sector-id');
        const item = linksRef.current.find(({ sector }) => sector.cellId === cellId);
        if (!item) return;

        event.preventDefault();
        void navigate({
            to: '/viewer/$cellId',
            params: { cellId: item.sector.cellId },
            search: { sectorName: item.sector.name ?? undefined },
        });
    };

    useLayoutEffect(() => {
        const svg = svgRef.current;
        const group = groupRef.current;
        if (!map || !svg || !group) return;

        // This group is owned by the overlay. Cache its DOM nodes and only move
        // links that enter or leave the buffered viewport.
        const links = prepareSectors(data, router).map(createSectorElement);
        linksRef.current = links;
        let mounted: typeof links = [];
        let viewport: LngLatBounds | null | undefined;
        let usesScreenPaths = false;

        const updateMountedLinks = () => {
            const nextViewport = getLinkViewport(map, viewport ?? null);
            if (nextViewport === viewport) return;
            viewport = nextViewport;

            const next = nextViewport
                ? links.filter(({ sector }) => nextViewport.intersects(sector.bounds))
                : links;
            const nextSet = new Set(next);
            for (const item of mounted) {
                if (!nextSet.has(item)) item.link.remove();
            }

            let cursor = group.firstChild;
            for (const { link } of next) {
                if (cursor === link) cursor = cursor.nextSibling;
                else group.insertBefore(link, cursor);
            }
            mounted = next;
        };

        const restoreFlatPaths = () => {
            if (!usesScreenPaths) return;

            for (const { path, sector } of links) path.setAttribute('d', sector.path);
            usesScreenPaths = false;
        };
        const hideOverlay = () => {
            svg.style.visibility = 'hidden';
        };
        const updateOverlay = () => {
            if (map.isMoving()) {
                hideOverlay();
                return;
            }

            updateMountedLinks();

            if (map.getPitch() === 0) {
                restoreFlatPaths();
                group.setAttribute('transform', getFlatMapTransform(map));
            } else {
                // Perspective requires screen-space paths. Keep the anchors and
                // reproject geometry only for sectors that can be on screen.
                group.removeAttribute('transform');
                usesScreenPaths = true;
                const bounds = map.getBounds();
                for (const { sector, path } of mounted) {
                    const nextPath = bounds.intersects(sector.bounds)
                        ? projectPolygon(sector.coordinates, (position) => map.project(position))
                        : '';
                    if (path.getAttribute('d') !== nextPath) path.setAttribute('d', nextPath);
                }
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
            group.replaceChildren();
            linksRef.current = [];
        };
    }, [map, data, router]);

    useLayoutEffect(() => {
        for (const {
            link,
            sector: { id, name },
        } of linksRef.current) {
            link.setAttribute(
                'aria-label',
                t('grid.openSector', { name: name ?? t('grid.unknownSector'), id })
            );
        }
    }, [map, data, router, t]);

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
            onClick={handleClick}
            width="100%"
            height="100%"
            style={{
                position: 'absolute',
                inset: 0,
                zIndex: 1,
                pointerEvents: 'none',
            }}
        >
            <g ref={groupRef} />
        </svg>,
        canvasContainer
    );
}
