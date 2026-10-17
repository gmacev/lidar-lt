import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = fs.readFileSync(
    new URL('../src/features/Viewer/utils/localRelief.ts', import.meta.url),
    'utf8'
);
const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness() {
    const timers = new Map(),
        frames = new Map(),
        workers = [];
    let nextTimer = 0;
    let nextFrame = 0;
    let now = 10000;
    class Texture {
        version = 0;
        userData = {};
        set needsUpdate(value) {
            if (value) this.version++;
        }
        dispose() {
            this.disposed = true;
        }
    }
    class Worker {
        constructor() {
            workers.push(this);
        }
        postMessage(data) {
            this.data = data;
        }
        terminate() {
            this.terminated = true;
        }
    }
    const context = vm.createContext({
        exports: {},
        Float32Array,
        Uint8Array,
        Date: { now: () => now },
        Worker,
        window: { THREE: { DataTexture: Texture, NearestFilter: 1003 } },
        setTimeout(callback, delay) {
            const id = ++nextTimer;
            timers.set(id, { callback, delay });
            return id;
        },
        clearTimeout(id) {
            timers.delete(id);
        },
        requestAnimationFrame(callback) {
            const id = nextFrame++;
            frames.set(id, callback);
            return id;
        },
        cancelAnimationFrame(id) {
            frames.delete(id);
        },
    });
    vm.runInContext(code + '\nexports.updateReliefAtlas = updateReliefAtlas;', context);
    const box = { min: { x: 100, y: 100, z: 10 }, max: { x: 200, y: 200, z: 20 } };
    const geometryNode = {
        name: 'r000',
        boundingBox: box,
        geometry: {
            attributes: {
                position: { array: new Float32Array([0, 0, 0, 50, 0, 0, 0, 50, 0]), count: 3 },
                classification: { array: new Uint8Array([2, 2, 2]), count: 3 },
            },
        },
    };
    const uniforms = Object.fromEntries(
        [
            'localReliefMap',
            'localReliefRange',
            'localReliefBounds',
            'localReliefGridSize',
            'localReliefReady',
            'localReliefDetailMap',
            'localReliefDetailSize',
            'localReliefDetailReady',
            'localReliefRegionBounds',
            'localReliefRegionSizes',
            'localReliefRegionSlots',
            'localReliefRegionCount',
        ].map((name) => [name, { value: name.endsWith('Map') ? null : 0 }])
    );
    const cloud = {
        boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 500, y: 500, z: 500 } },
        pcoGeometry: { spacing: 8 },
        root: {
            geometryNode: {
                name: 'r',
                boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 500, y: 500, z: 500 } },
                geometry: geometryNode.geometry,
                children: {
                    0: {
                        boundingBox: box,
                        children: { 0: { boundingBox: box, children: { 0: geometryNode } } },
                    },
                },
            },
        },
        // Native render nodes carry the bounds on geometryNode, not themselves.
        visibleNodes: [{ name: 'r000', geometryNode }],
        material: { activeAttributeName: 'local-relief', uniforms },
    };
    function frame() {
        const entry = frames.entries().next().value;
        assert.ok(entry, 'missing animation frame');
        frames.delete(entry[0]);
        entry[1]();
    }
    return {
        ...context.exports,
        cloud,
        workers,
        timers,
        frames,
        frame,
        advance: () => {
            now += 1000;
        },
    };
}

test('native geometry-node bounds and offsets reach the detailed worker', () => {
    const h = harness();
    h.configureLocalRelief(h.cloud);
    assert.equal(h.workers.length, 0);
    assert.ok([...h.timers.values()].every((timer) => timer.delay < 1500));
    h.frame();
    const worker = h.workers[0];
    assert.equal(worker.data.type, 'detail');
    assert.equal(worker.data.radius, 10);
    assert.deepEqual(Array.from(worker.data.bounds), [0, 0, 500, 500]);
    assert.deepEqual(Array.from(worker.data.sectorBounds), [0, 0, 500, 500]);
    assert.deepEqual(Array.from(worker.data.nodes[1].offset), [100, 100, 10]);
    assert.notEqual(
        worker.data.nodes[1].positions,
        h.cloud.visibleNodes[0].geometryNode.geometry.attributes.position.array
    );
    h.disposeLocalRelief(h.cloud);
    assert.equal(worker.terminated, true);
    assert.equal(h.timers.size, 0);
    assert.equal(h.frames.size, 0);
});

test('atlas updates retain slots and upload one tile while preserving logical region order and pixels', () => {
    const h = harness();
    const grid = (value, width = 2) => ({
        data: new Uint8Array(width * 2 * 4).fill(value),
        width,
        height: 2,
        bounds: [0, 0, width, 2],
    });
    const left = grid(10),
        right = grid(20);
    let result = h.updateReliefAtlas(undefined, [
        ['left', left],
        ['right', right],
    ]);
    assert.equal(result.resized, true);
    const original = result.atlas.data;
    result = h.updateReliefAtlas(result.atlas, [
        ['right', right],
        ['left', left],
    ]);
    assert.equal(result.resized, false);
    assert.equal(result.rectangles.length, 0, 'LRU ordering alone must not repack pixels');
    assert.deepEqual(Array.from(result.indices).slice(0, 2), [1, 0]);
    const updated = grid(30);
    result = h.updateReliefAtlas(result.atlas, [
        ['right', right],
        ['left', updated],
    ]);
    assert.equal(result.atlas.data, original, 'keep the complete CPU mirror in place');
    assert.equal(result.rectangles.length, 1);
    assert.equal(result.rectangles[0].data.byteLength * 9, result.atlas.data.byteLength);
    assert.equal(result.atlas.data[0], 30);
    assert.equal(result.atlas.data[8], 20);
    const evicted = grid(40, 1);
    result = h.updateReliefAtlas(result.atlas, [
        ['right', right],
        ['new', evicted],
    ]);
    assert.equal(result.rectangles.length, 1);
    assert.equal(result.atlas.data[0], 40);
    assert.equal(result.atlas.data[4], 0, 'reused tiles clear old padding');
    result = h.updateReliefAtlas(result.atlas, [
        ['right', right],
        ['new', evicted],
        ['larger', grid(50, 4)],
    ]);
    assert.equal(result.resized, true);
    assert.notEqual(result.atlas.data, original);
    assert.equal(result.atlas.slots.filter(Boolean).length, 3);
});

test('range changes only contrast; radius cancels obsolete work and rebuilds loaded grids', () => {
    const h = harness();
    h.configureLocalRelief(h.cloud);
    h.frame();
    const old = h.workers[0];
    h.setLocalReliefSettings(h.cloud, 10, 0.5);
    assert.equal(h.cloud.material.uniforms.localReliefRange.value, 0.5);
    assert.equal(old.terminated, undefined, 'contrast must not restart terrain processing');
    h.setLocalReliefSettings(h.cloud, 35, 0.5);
    assert.equal(old.terminated, true);
    h.frame();
    assert.equal(h.workers[1].data.radius, 35);
    old.onmessage({
        data: { data: new Uint8Array(16), width: 2, height: 2, bounds: [0, 0, 500, 500] },
    });
    assert.equal(
        h.cloud.material.uniforms.localReliefDetailReady.value,
        0,
        'late old-radius results must not be displayed'
    );
    h.workers[1].onmessage({
        data: { data: new Uint8Array(16), width: 2, height: 2, bounds: [0, 0, 500, 500] },
    });
    assert.equal(h.cloud.material.uniforms.localReliefDetailReady.value, 1);
    h.disposeLocalRelief(h.cloud);
});

test('zooming between LODs reuses fixed terrain samples, grid and texture', () => {
    const h = harness();
    h.configureLocalRelief(h.cloud);
    h.frame();
    const worker = h.workers[0];
    assert.equal(worker.data.cellSize, 2);
    worker.onmessage({
        data: { data: new Uint8Array(16), width: 2, height: 2, bounds: [0, 0, 500, 500] },
    });
    const texture = h.cloud.material.uniforms.localReliefDetailMap.value;
    const originalBytes = texture.image.data;
    h.cloud.visibleNodes[0] = {
        name: 'r000000',
        geometryNode: h.cloud.visibleNodes[0].geometryNode,
    };
    h.frame();
    assert.equal(h.workers.length, 1, 'deeper render LOD must not rebuild terrain');
    h.cloud.visibleNodes[0].name = 'r';
    h.frame();
    assert.equal(h.workers.length, 1, 'overview must not replace the cached detailed grid');
    assert.equal(texture.image.data, originalBytes);
    h.disposeLocalRelief(h.cloud);
    assert.equal(texture.disposed, true);
    assert.equal(h.timers.size, 0);
    assert.equal(h.frames.size, 0);
});

test('additional fixed-level coverage fills gaps without recoloring established cells', () => {
    const h = harness();
    h.configureLocalRelief(h.cloud);
    h.frame();
    const bytes = new Uint8Array([160, 140, 255, 255, 128, 128, 0, 0]);
    h.workers[0].onmessage({
        data: { data: bytes, width: 2, height: 1, bounds: [0, 0, 500, 500] },
    });
    const texture = h.cloud.material.uniforms.localReliefDetailMap.value;
    const leaf = h.cloud.visibleNodes[0].geometryNode;
    const originalAtlas = texture.image.data;
    const initialVersion = texture.version;
    h.cloud.root.geometryNode.children[0].children[0].children[1] = { ...leaf, name: 'r001' };
    h.frame();
    assert.equal(h.workers.length, 2);
    h.workers[1].onmessage({
        data: {
            data: new Uint8Array([200, 210, 255, 255, 180, 170, 255, 255]),
            width: 2,
            height: 1,
            bounds: [0, 0, 500, 500],
        },
    });
    assert.equal(h.cloud.material.uniforms.localReliefDetailMap.value, texture);
    assert.equal(texture.image.data, originalAtlas);
    assert.equal(texture.userData.potreeReliefUpdates.baseVersion, initialVersion);
    assert.equal(texture.userData.potreeReliefUpdates.rectangles.length, 1);
    assert.deepEqual(
        Array.from(texture.image.data.subarray(0, 8)),
        [160, 140, 255, 255, 180, 170, 255, 255]
    );
    delete h.cloud.root.geometryNode.children[0].children[0].children[1];
    h.frame();
    assert.equal(h.workers.length, 2, 'eviction must not erase cached terrain');
    h.disposeLocalRelief(h.cloud);
});

test('sparse overview waits for detailed data instead of substituting a broader filter', () => {
    const h = harness();
    h.cloud.visibleNodes[0].name = 'r';
    h.configureLocalRelief(h.cloud);
    h.frame();
    assert.equal(h.workers.length, 0);
    assert.equal(h.timers.size, 0);
    assert.equal(h.cloud.material.localReliefStatus, 'loading');
    h.cloud.visibleNodes[0].name = 'r000';
    h.frame();
    assert.equal(h.workers[0].data.type, 'detail');
    h.disposeLocalRelief(h.cloud);
    assert.ok(h.workers.every((worker) => worker.terminated));
    assert.equal(h.frames.size, 0);
});

test('camera-enabled live coverage runs at root LOD and updates as loaded points change', () => {
    const h = harness();
    h.cloud.visibleNodes[0].name = 'r';
    const projection = {
        elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        clone() {
            return this;
        },
        multiply() {
            return this;
        },
    };
    h.cloud.updateMatrixWorld = () => {};
    h.configureLocalRelief(h.cloud, () => ({
        projectionMatrix: projection,
        matrixWorldInverse: projection,
    }));
    h.frame();
    const worker = h.workers[0];
    assert.equal(worker.data.type, 'live');
    assert.notEqual(
        worker.data.nodes[0].positions,
        h.cloud.visibleNodes[0].geometryNode.geometry.attributes.position.array
    );
    worker.onmessage({
        data: {
            data: new Uint8Array([180, 180, 255, 255]),
            width: 1,
            height: 1,
            bounds: [0, 0, 500, 500],
        },
    });
    assert.equal(h.cloud.material.uniforms.localReliefReady.value, 1);
    assert.equal(h.cloud.material.localReliefStatus, 'ready');
    h.frame();
    assert.equal(h.workers.length, 1, 'unchanged loaded points must not rebuild each frame');
    h.advance();
    h.cloud.visibleNodes[0].name = 'r0';
    h.frame();
    assert.equal(
        h.workers.length,
        2,
        'new loaded coverage must update even below the detail threshold'
    );
    assert.equal(h.workers[1].data.type, 'live');
    h.disposeLocalRelief(h.cloud);
    assert.equal(h.workers[1].terminated, true);
    assert.equal(h.cloud.material.uniforms.localReliefMap.value, null);
    assert.equal(h.frames.size, 0);
});

test('unsupported detail is attempted once until additional source coverage loads', () => {
    const h = harness();
    h.configureLocalRelief(h.cloud);
    h.frame();
    h.workers[0].onmessage({ data: null });
    h.frame();
    h.frame();
    assert.equal(h.workers.length, 1);
    h.disposeLocalRelief(h.cloud);
});

test('panning restores cached world regions while keeping at most eight regions', () => {
    const h = harness();
    const sector = { min: { x: 0, y: 0, z: 0 }, max: { x: 6000, y: 6000, z: 500 } };
    h.cloud.boundingBox = sector;
    const root = h.cloud.root.geometryNode;
    root.boundingBox = sector;
    root.children[0].boundingBox = sector;
    const parent = root.children[0].children[0];
    parent.boundingBox = sector;
    const original = h.cloud.visibleNodes[0].geometryNode;
    const leaves = [];
    for (let i = 0; i < 9; i++) {
        const name = i < 8 ? `r00${i}` : 'r010';
        const leaf = {
            ...original,
            name,
            boundingBox: {
                min: { x: 512 * i + 100, y: 100, z: 10 },
                max: { x: 512 * i + 200, y: 200, z: 20 },
            },
        };
        leaves.push({ name, geometryNode: leaf });
        if (i < 8) parent.children[i] = leaf;
        else root.children[0].children[1] = { boundingBox: sector, children: { 0: leaf } };
    }
    h.configureLocalRelief(h.cloud);
    for (let i = 0; i < 9; i++) {
        h.cloud.visibleNodes = [leaves[i]];
        h.frame();
        const worker = h.workers.at(-1);
        worker.onmessage({
            data: {
                data: new Uint8Array([i, 128, 255, 255]),
                width: 1,
                height: 1,
                bounds: worker.data.bounds,
            },
        });
    }
    assert.equal(h.workers.length, 9);
    h.cloud.visibleNodes = [leaves[8]];
    h.frame();
    assert.equal(h.workers.length, 9, 'current region must not rebuild');
    h.cloud.visibleNodes = [leaves[0]];
    h.frame();
    assert.equal(
        h.workers.length,
        10,
        'oldest region should be evicted after eight cached regions'
    );
    h.workers.at(-1).onmessage({
        data: {
            data: new Uint8Array([0, 128, 255, 255]),
            width: 1,
            height: 1,
            bounds: h.workers.at(-1).data.bounds,
        },
    });
    h.cloud.visibleNodes = [leaves[8]];
    h.frame();
    assert.equal(h.workers.length, 10, 'returning to a cached region must not rebuild');
    const uniforms = h.cloud.material.uniforms;
    assert.equal(uniforms.localReliefRegionCount.value, 8);
    const bounds = uniforms.localReliefRegionBounds.value;
    const slot = Array.from({ length: 8 }, (_, i) => i).find((i) => bounds[4 * i] === 3840);
    assert.notEqual(slot, undefined);
    const image = uniforms.localReliefDetailMap.value.image;
    const tile = uniforms.localReliefRegionSlots.value[slot];
    const pixel =
        4 *
        (Math.floor(tile / 3) * (image.height / 3) * image.width + (tile % 3) * (image.width / 3));
    assert.equal(image.data[pixel], 8);
    h.disposeLocalRelief(h.cloud);
});

test('two visible structures keep both regional maps when the view midpoint moves', () => {
    const h = harness();
    const sector = { min: { x: 0, y: 0, z: 0 }, max: { x: 2000, y: 1000, z: 500 } };
    h.cloud.boundingBox = sector;
    const root = h.cloud.root.geometryNode;
    root.boundingBox = sector;
    root.children[0].boundingBox = sector;
    const parent = root.children[0].children[0];
    parent.boundingBox = sector;
    const left = h.cloud.visibleNodes[0];
    const right = {
        name: 'r001',
        geometryNode: {
            ...left.geometryNode,
            name: 'r001',
            boundingBox: {
                min: { x: 900, y: 100, z: 10 },
                max: { x: 960, y: 200, z: 20 },
            },
        },
    };
    parent.children[1] = right.geometryNode;
    h.cloud.visibleNodes = [left, right];
    h.configureLocalRelief(h.cloud);
    for (let i = 0; i < 2; i++) {
        h.frame();
        const worker = h.workers.at(-1);
        worker.onmessage({
            data: {
                data: new Uint8Array([160 + i * 30, 128, 255, 255]),
                width: 1,
                height: 1,
                bounds: worker.data.bounds,
            },
        });
    }
    const uniforms = h.cloud.material.uniforms;
    assert.equal(uniforms.localReliefRegionCount.value, 2);
    const bounds = uniforms.localReliefRegionBounds.value;
    for (const x of [150, 930]) {
        assert.ok(
            [0, 1].some((slot) => x >= bounds[4 * slot] && x <= bounds[4 * slot + 2]),
            `missing structure ${x}`
        );
    }
    const bytes = uniforms.localReliefDetailMap.value.image.data;
    assert.ok(bytes.includes(160) && bytes.includes(190));
    right.name = 'r001000';
    h.frame();
    assert.equal(h.workers.length, 2, 'changing the deepest focus must not replace either map');
    assert.equal(uniforms.localReliefDetailMap.value.image.data, bytes);
    h.disposeLocalRelief(h.cloud);
});

test('atlas packing keeps edge-region sizes and neighboring colors separate', () => {
    const h = harness();
    const first = {
        data: new Uint8Array([160, 128, 255, 255]),
        width: 1,
        height: 1,
        bounds: [0, 0, 500, 500],
    };
    const second = {
        data: new Uint8Array([200, 128, 255, 255, 210, 128, 255, 255]),
        width: 2,
        height: 1,
        bounds: [256, 0, 1280, 500],
    };
    const result = h.updateReliefAtlas(undefined, [
        ['first', first],
        ['second', second],
    ]);
    const atlas = result.atlas;
    assert.equal(result.count, 2);
    assert.deepEqual(Array.from(result.sizes.slice(0, 4)), [1, 1, 2, 1]);
    assert.equal(atlas.data[0], 160);
    assert.equal(atlas.data[8], 200);
    assert.equal(atlas.data[12], 210);
    assert.deepEqual(Array.from(result.bounds.slice(0, 8)), [...first.bounds, ...second.bounds]);
    const fullRegion = {
        data: new Uint8Array(513 * 513 * 4),
        width: 513,
        height: 513,
        bounds: [0, 0, 1024, 1024],
    };
    const full = h.updateReliefAtlas(
        undefined,
        Array.from({ length: 8 }, (_, i) => [String(i), fullRegion])
    );
    const fullAtlas = full.atlas;
    assert.equal(fullAtlas.width, 1539);
    assert.equal(fullAtlas.height, 1539);
    assert.equal(full.count, 8);
});
