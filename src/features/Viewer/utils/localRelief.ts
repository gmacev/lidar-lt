import type { PointCloud } from '@/common/types/potree';
import type { Camera } from 'three';

export type LocalReliefStatus = 'loading' | 'ready' | 'unavailable';

interface ReliefState {
    atlas?: ReliefAtlas;
    radius: number;
    revision: number;
    getCamera?: () => Camera;
    liveWorker?: Worker;
    liveSignature?: string;
    liveStarted?: number;
    detailFrame?: number;
    detailWorker?: Worker;
    regions: Map<string, CachedRegion>;
    attemptedSources: Map<string, string>;
}

interface ReliefGrid {
    data: Uint8Array;
    width: number;
    height: number;
    bounds: number[];
}

interface CachedRegion {
    grid: ReliefGrid;
    sources: Set<string>;
}

interface ReliefAtlas {
    data: Uint8Array;
    width: number;
    height: number;
    tileWidth: number;
    tileHeight: number;
    slots: ({ key: string; grid: ReliefGrid } | undefined)[];
}

interface ReliefTextureUpdates {
    baseVersion: number;
    rectangles: { x: number; y: number; width: number; height: number; data: Uint8Array }[];
}

function updateReliefAtlas(previous: ReliefAtlas | undefined, entries: [string, ReliefGrid][]) {
    const tileWidth = Math.max(previous?.tileWidth ?? 2, ...entries.map(([, grid]) => grid.width));
    const tileHeight = Math.max(
        previous?.tileHeight ?? 2,
        ...entries.map(([, grid]) => grid.height)
    );
    const resized =
        !previous || tileWidth !== previous.tileWidth || tileHeight !== previous.tileHeight;
    const atlas: ReliefAtlas = resized
        ? {
              data: new Uint8Array(3 * tileWidth * 3 * tileHeight * 4),
              width: 3 * tileWidth,
              height: 3 * tileHeight,
              tileWidth,
              tileHeight,
              slots: Array.from({ length: 8 }, () => undefined),
          }
        : previous;
    const keys = new Set(entries.map(([key]) => key));
    for (let i = 0; i < 8; i++)
        if (!keys.has(atlas.slots[i]?.key ?? '')) atlas.slots[i] = undefined;
    const bounds = new Array<number>(32).fill(0),
        sizes = new Array<number>(16).fill(0),
        indices = new Array<number>(8).fill(0);
    const rectangles: { x: number; y: number; width: number; height: number; data: Uint8Array }[] =
        [];
    entries.forEach(([key, grid], index) => {
        let slot = atlas.slots.findIndex((entry) => entry?.key === key);
        if (slot < 0) slot = Array.from({ length: 8 }, (_, i) => i).find((i) => !atlas.slots[i])!;
        indices[index] = slot;
        bounds.splice(4 * index, 4, ...grid.bounds);
        sizes[2 * index] = grid.width;
        sizes[2 * index + 1] = grid.height;
        if (atlas.slots[slot]?.grid === grid) return;
        const x = (slot % 3) * tileWidth,
            y = Math.floor(slot / 3) * tileHeight;
        const data = new Uint8Array(tileWidth * tileHeight * 4);
        for (let row = 0; row < grid.height; row++)
            data.set(
                grid.data.subarray(row * grid.width * 4, (row + 1) * grid.width * 4),
                row * tileWidth * 4
            );
        for (let row = 0; row < tileHeight; row++)
            atlas.data.set(
                data.subarray(row * tileWidth * 4, (row + 1) * tileWidth * 4),
                ((y + row) * atlas.width + x) * 4
            );
        atlas.slots[slot] = { key, grid };
        rectangles.push({ x, y, width: tileWidth, height: tileHeight, data });
    });
    return { atlas, bounds, sizes, indices, count: entries.length, rectangles, resized };
}

const states = new WeakMap<PointCloud, ReliefState>();

function updateLiveRelief(pointcloud: PointCloud, state: ReliefState) {
    if (!state.getCamera || state.liveWorker || Date.now() - (state.liveStarted ?? 0) < 1000)
        return;
    const camera = state.getCamera();
    pointcloud.updateMatrixWorld(true);
    const projection = camera.projectionMatrix
        .clone()
        .multiply(camera.matrixWorldInverse)
        .multiply(pointcloud.matrixWorld).elements;
    const seen = new Set();
    const loaded = (pointcloud.visibleNodes ?? []).filter((node) => {
        const geometry = node.geometryNode?.geometry;
        if (
            !geometry?.attributes?.position ||
            !geometry.attributes.classification ||
            seen.has(geometry)
        )
            return false;
        seen.add(geometry);
        return true;
    });
    if (!loaded.length) return;
    const signature =
        projection.join(',') +
        ':' +
        loaded
            .map(
                (node) =>
                    `${node.name}:${node.geometryNode!.geometry!.attributes!.classification!.array.length}`
            )
            .join(',');
    if (signature === state.liveSignature) return;
    state.liveSignature = signature;
    state.liveStarted = Date.now();
    try {
        const nodes = loaded.map((node) => {
            const attributes = node.geometryNode!.geometry!.attributes!;
            const min = (node.geometryNode?.boundingBox ?? node.boundingBox).min;
            return {
                positions: new Float32Array(attributes.position!.array),
                classifications: new Uint8Array(attributes.classification!.array),
                offset: [min.x, min.y, min.z],
            };
        });
        const worker = new Worker('/potree/workers/LocalReliefWorker.js', { type: 'module' });
        const revision = state.revision;
        state.liveWorker = worker;
        worker.onerror = () => {
            if (state.revision !== revision) return;
            worker.terminate();
            state.liveWorker = undefined;
            state.liveSignature = undefined;
        };
        worker.onmessage = ({ data }: MessageEvent<ReliefGrid | null>) => {
            if (state.revision !== revision) return;
            worker.terminate();
            state.liveWorker = undefined;
            if (states.get(pointcloud) !== state || pointcloud.pcoGeometry.disposed || !data)
                return;
            const material = pointcloud.material;
            const THREE = window.THREE;
            const texture = material.uniforms.localReliefMap.value ?? new THREE.DataTexture();
            texture.image = { data: data.data, width: data.width, height: data.height };
            texture.minFilter = THREE.NearestFilter;
            texture.magFilter = THREE.NearestFilter;
            texture.generateMipmaps = false;
            texture.needsUpdate = true;
            material.uniforms.localReliefMap.value = texture;
            material.uniforms.localReliefBounds.value = data.bounds;
            material.uniforms.localReliefGridSize.value = [data.width, data.height];
            material.uniforms.localReliefReady.value = 1;
            material.localReliefStatus = 'ready';
        };
        const box = pointcloud.boundingBox;
        worker.postMessage(
            {
                type: 'live',
                radius: state.radius,
                nodes,
                projection: Array.from(projection),
                sectorBounds: [box.min.x, box.min.y, box.max.x, box.max.y],
            },
            nodes.flatMap((node) => [node.positions.buffer, node.classifications.buffer])
        );
    } catch {
        state.liveWorker?.terminate();
        state.liveWorker = undefined;
        state.liveSignature = undefined;
    }
}

function showRegions(pointcloud: PointCloud, state: ReliefState) {
    const update = updateReliefAtlas(
        state.atlas,
        [...state.regions].map(([key, { grid }]) => [key, grid])
    );
    const atlas = update.atlas;
    state.atlas = atlas;
    const material = pointcloud.material;
    const THREE = window.THREE;
    const texture = material.uniforms.localReliefDetailMap.value ?? new THREE.DataTexture();
    texture.userData ??= {};
    if (update.resized) {
        delete texture.userData.potreeReliefUpdates;
    } else if (update.rectangles.length) {
        const pending: ReliefTextureUpdates = (texture.userData.potreeReliefUpdates as
            ReliefTextureUpdates | undefined) ?? {
            baseVersion: texture.version,
            rectangles: [],
        };
        pending.rectangles.push(...update.rectangles);
        texture.userData.potreeReliefUpdates = pending;
    }
    texture.image = { data: atlas.data, width: atlas.width, height: atlas.height };
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    if (update.resized || update.rectangles.length) texture.needsUpdate = true;
    material.uniforms.localReliefDetailMap.value = texture;
    material.uniforms.localReliefDetailSize.value = [atlas.width, atlas.height];
    material.uniforms.localReliefRegionBounds.value = update.bounds;
    material.uniforms.localReliefRegionSizes.value = update.sizes;
    material.uniforms.localReliefRegionSlots.value = update.indices;
    material.uniforms.localReliefRegionCount.value = update.count;
    material.uniforms.localReliefDetailReady.value = 1;
    material.localReliefStatus = 'ready';
}

function updateDetailedRelief(pointcloud: PointCloud, state: ReliefState) {
    if (states.get(pointcloud) !== state || pointcloud.pcoGeometry.disposed) return;
    const poll = () => {
        if (states.get(pointcloud) !== state || pointcloud.pcoGeometry.disposed) return;
        state.detailFrame = requestAnimationFrame(() => updateDetailedRelief(pointcloud, state));
    };
    if (pointcloud.material.activeAttributeName !== 'local-relief') {
        poll();
        return;
    }
    updateLiveRelief(pointcloud, state);
    if (state.detailWorker) {
        poll();
        return;
    }
    const visible = (pointcloud.visibleNodes ?? []).filter(
        (node) => node.geometryNode?.geometry?.attributes?.position
    );
    // Always analyze the same sampling level, even when deeper nodes render.
    // A 2 m raster is fed by points with at most ~1 m octree spacing.
    const targetLevel = Math.max(
        3,
        Math.ceil(Math.log2(Math.max(1, pointcloud.pcoGeometry.spacing)))
    );
    const depth = Math.max(0, ...visible.map((node) => node.name.length - 1));
    if (depth < targetLevel) {
        poll();
        return;
    }
    const focus = visible.filter((node) => node.name.length - 1 >= depth - 1);
    const boxes = focus.flatMap((node) => {
        const box = node.geometryNode?.boundingBox ?? node.boundingBox;
        return box ? [box] : [];
    });
    if (!boxes.length) {
        poll();
        return;
    }
    const box = pointcloud.boundingBox;
    const centerX =
        (Math.min(...boxes.map((b) => b.min.x)) + Math.max(...boxes.map((b) => b.max.x))) / 2;
    const centerY =
        (Math.min(...boxes.map((b) => b.min.y)) + Math.max(...boxes.map((b) => b.max.y))) / 2;
    // Cover every visible core, not just the core around the deepest-node
    // midpoint. The atlas keeps neighboring regions available simultaneously.
    const wanted = new Set<string>();
    for (const visibleNode of visible) {
        if (visibleNode.name.length - 1 < targetLevel) continue;
        const b = visibleNode.geometryNode?.boundingBox ?? visibleNode.boundingBox;
        if (!b) continue;
        const minX = Math.max(0, Math.floor((b.min.x - box.min.x) / 512));
        const minY = Math.max(0, Math.floor((b.min.y - box.min.y) / 512));
        const maxX = Math.floor((Math.min(b.max.x, box.max.x) - box.min.x - 0.001) / 512);
        const maxY = Math.floor((Math.min(b.max.y, box.max.y) - box.min.y - 0.001) / 512);
        for (let y = minY; y <= maxY; y++)
            for (let x = minX; x <= maxX; x++) wanted.add(`${x},${y}`);
    }
    const keys = [...wanted]
        .sort((a, b) => {
            const distance = (key: string) => {
                const [x, y] = key.split(',').map(Number);
                return (
                    (box.min.x + (x + 0.5) * 512 - centerX) ** 2 +
                    (box.min.y + (y + 0.5) * 512 - centerY) ** 2
                );
            };
            return distance(a) - distance(b);
        })
        .slice(0, 8);
    // Touch visible cached regions before choosing an eviction candidate.
    for (const key of keys) {
        const cached = state.regions.get(key);
        if (cached) {
            state.regions.delete(key);
            state.regions.set(key, cached);
        }
    }
    for (const key of keys) {
        const [tx, ty] = key.split(',').map(Number);
        const bounds = [
            Math.max(box.min.x, box.min.x + tx * 512 - 256),
            Math.max(box.min.y, box.min.y + ty * 512 - 256),
            Math.min(box.max.x, box.min.x + (tx + 1) * 512 + 256),
            Math.min(box.max.y, box.min.y + (ty + 1) * 512 + 256),
        ];
        const cached = state.regions.get(key);
        const selected: {
            name: string;
            node: NonNullable<typeof pointcloud.root>['geometryNode'];
        }[] = [];
        const visit = (node: NonNullable<typeof pointcloud.root>['geometryNode'], name: string) => {
            if (!node || name.length - 1 > targetLevel) return;
            const b = node.boundingBox;
            if (
                !b ||
                b.max.x < bounds[0] ||
                b.max.y < bounds[1] ||
                b.min.x > bounds[2] ||
                b.min.y > bounds[3]
            )
                return;
            if (node.geometry?.attributes?.position && node.geometry.attributes.classification) {
                selected.push({ name, node });
            }
            for (const [index, child] of Object.entries(node.children ?? {}))
                visit(child, name + index);
        };
        visit(pointcloud.root?.geometryNode, 'r');
        if (
            !selected.length ||
            (cached && selected.every(({ name }) => cached.sources.has(name)))
        ) {
            continue;
        }
        const signature = key + ':' + selected.map(({ name }) => name).join(',');
        if (state.attemptedSources.get(key) === signature) continue;
        state.attemptedSources.set(key, signature);
        while (state.attemptedSources.size > 16)
            state.attemptedSources.delete(state.attemptedSources.keys().next().value!);
        try {
            const nodes = selected.map(({ node }) => {
                const attributes = node!.geometry!.attributes!;
                const offset = node!.boundingBox!.min;
                return {
                    positions: new Float32Array(attributes.position!.array),
                    classifications: new Uint8Array(attributes.classification!.array),
                    offset: [offset.x, offset.y, offset.z],
                };
            });
            const worker = new Worker('/potree/workers/LocalReliefWorker.js', { type: 'module' });
            const revision = state.revision;
            state.detailWorker = worker;
            const sources = new Set([
                ...(cached?.sources ?? []),
                ...selected.map(({ name }) => name),
            ]);
            worker.onerror = () => {
                if (state.revision !== revision) return;
                worker.terminate();
                state.detailWorker = undefined;
                poll();
            };
            worker.onmessage = ({ data }: MessageEvent<ReliefGrid | null>) => {
                if (state.revision !== revision) return;
                worker.terminate();
                state.detailWorker = undefined;
                if (states.get(pointcloud) !== state || pointcloud.pcoGeometry.disposed) return;
                if (data) {
                    if (cached) {
                        // Preserve established colors; new loading can fill gaps,
                        // but eviction/deeper LOD must not recolor supported ground.
                        for (let i = 0; i < data.data.length; i += 4) {
                            const old = cached.grid.data;
                            if (old[i + 3] >= 250 || old[i + 3] >= data.data[i + 3]) {
                                data.data.set(old.subarray(i, i + 4), i);
                            }
                        }
                    }
                    state.regions.delete(key);
                    state.regions.set(key, { grid: data, sources });
                    while (state.regions.size > 8) {
                        const oldest = state.regions.keys().next().value!;
                        state.regions.delete(oldest);
                        state.attemptedSources.delete(oldest);
                    }
                    showRegions(pointcloud, state);
                }
                poll();
            };
            worker.postMessage(
                {
                    type: 'detail',
                    radius: state.radius,
                    nodes,
                    bounds,
                    sectorBounds: [box.min.x, box.min.y, box.max.x, box.max.y],
                    cellSize: 2,
                },
                nodes.flatMap((node) => [node.positions.buffer, node.classifications.buffer])
            );
        } catch {
            state.detailWorker?.terminate();
            state.detailWorker = undefined;
            poll();
        }
        return;
    }
    poll();
}

export function configureLocalRelief(pointcloud: PointCloud, getCamera?: () => Camera) {
    const material = pointcloud.material;
    const previous = states.get(pointcloud);
    if (previous) {
        previous.getCamera = getCamera ?? previous.getCamera;
        return;
    }
    const state: ReliefState = {
        regions: new Map(),
        attemptedSources: new Map(),
        getCamera,
        radius: 10,
        revision: 0,
    };
    states.set(pointcloud, state);
    material.localReliefStatus = 'loading';
    state.detailFrame = requestAnimationFrame(() => updateDetailedRelief(pointcloud, state));
}

export function setLocalReliefSettings(pointcloud: PointCloud, radius: number, range: number) {
    if (!Number.isFinite(radius) || !Number.isFinite(range)) return;
    const material = pointcloud.material;
    material.uniforms.localReliefRange.value = Math.max(0.1, Math.min(2, range));
    const state = states.get(pointcloud);
    const nextRadius = Math.max(0, Math.min(50, Math.round(radius)));
    if (!state || state.radius === nextRadius) return;
    state.radius = nextRadius;
    state.revision++;
    state.liveWorker?.terminate();
    state.detailWorker?.terminate();
    state.liveWorker = undefined;
    state.detailWorker = undefined;
    state.liveSignature = undefined;
    state.liveStarted = 0;
    state.regions.clear();
    state.attemptedSources.clear();
    material.uniforms.localReliefDetailReady.value = 0;
    material.localReliefStatus = 'loading';
    if (state.detailFrame !== undefined) cancelAnimationFrame(state.detailFrame);
    state.detailFrame = requestAnimationFrame(() => updateDetailedRelief(pointcloud, state));
}

export function disposeLocalRelief(pointcloud: PointCloud) {
    const state = states.get(pointcloud);
    if (state?.detailFrame !== undefined) cancelAnimationFrame(state.detailFrame);
    state?.detailWorker?.terminate();
    state?.liveWorker?.terminate();
    pointcloud.material.uniforms.localReliefMap.value?.dispose();
    pointcloud.material.uniforms.localReliefMap.value = null;
    pointcloud.material.uniforms.localReliefDetailMap.value?.dispose();
    pointcloud.material.uniforms.localReliefDetailMap.value = null;
    state?.regions.clear();
    states.delete(pointcloud);
}
