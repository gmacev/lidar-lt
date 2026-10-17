import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { buildSlrmGrid } from '../public/potree/workers/LocalReliefWorker.js';

const threeContext = vm.createContext({ console });
vm.runInContext(
    fs.readFileSync(new URL('../public/libs/three.js/build/three.min.js', import.meta.url), 'utf8'),
    threeContext
);
const THREE = threeContext.THREE;
const potreeSource = fs.readFileSync(
    new URL('../public/potree/potree.js', import.meta.url),
    'utf8'
);
const textureSource = potreeSource.slice(
    potreeSource.indexOf('\tclass WebGLTexture {'),
    potreeSource.indexOf('\tclass WebGLBuffer {')
);

// Potree bundles its own Three.js classes. An application DataTexture must still
// reach texImage2D even when it is not an instance of that bundled constructor.
class BundledDataTexture {}
class BundledCanvasTexture {}
class BundledTexture {}

function uploader() {
    const calls = [];
    const patches = [];
    const gl = {
        TEXTURE_2D: 3553,
        TEXTURE_WRAP_S: 10242,
        TEXTURE_WRAP_T: 10243,
        CLAMP_TO_EDGE: 33071,
        TEXTURE_MAG_FILTER: 10240,
        TEXTURE_MIN_FILTER: 10241,
        createTexture: () => ({}),
        bindTexture() {},
        pixelStorei() {},
        texParameteri() {},
        texImage2D: (...args) => calls.push(args),
        texSubImage2D: (...args) => patches.push(args),
    };
    const context = vm.createContext({
        DataTexture: BundledDataTexture,
        CanvasTexture: BundledCanvasTexture,
        Texture: BundledTexture,
        paramThreeToGL: (gl, value) => value,
    });
    vm.runInContext(`${textureSource}\nglobalThis.UploadTexture = WebGLTexture;`, context);
    return { gl, calls, patches, UploadTexture: context.UploadTexture };
}

function groundGrid() {
    const positions = [],
        classifications = [];
    for (let y = 0; y <= 100; y += 10) {
        for (let x = 0; x <= 100; x += 10) {
            positions.push(x, y, 100 + (x === 50 && y === 50 ? 0.5 : 0));
            classifications.push(2);
        }
    }
    return buildSlrmGrid({
        nodes: [{ positions, classifications, offset: [0, 0, 0] }],
        bounds: [0, 0, 100, 100],
    });
}

test('application terrain texture uploads its packed residual bytes into Potree', () => {
    const grid = groundGrid();
    const texture = new THREE.DataTexture(grid.data, grid.width, grid.height);
    assert.equal(texture instanceof BundledDataTexture, false);
    const { gl, calls, UploadTexture } = uploader();
    new UploadTexture(gl, texture);
    assert.equal(calls.length, 1, 'the terrain reference must be uploaded, not silently skipped');
    assert.equal(calls[0][3], grid.width);
    assert.equal(calls[0][4], grid.height);
    assert.equal(calls[0][8], grid.data);
    // Decode the uploaded center: the mound must have a positive local height.
    const bytes = calls[0][8];
    const i = 4 * (25 * grid.width + 25);
    const residual = (bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2]) / 4096 - 2048;
    assert.ok(residual > 0.1 && residual < 0.5);
});

test('relief atlas patches upload only changed tiles and recreated GPU textures upload the complete image', () => {
    const texture = new THREE.DataTexture(new Uint8Array(6 * 6 * 4), 6, 6);
    texture.userData = {};
    const { gl, calls, patches, UploadTexture } = uploader();
    const uploaded = new UploadTexture(gl, texture);
    const data = new Uint8Array(2 * 2 * 4).fill(180);
    texture.userData.potreeReliefUpdates = {
        baseVersion: texture.version,
        rectangles: [{ x: 2, y: 2, width: 2, height: 2, data }],
    };
    for (let row = 0; row < 2; row++)
        texture.image.data.set(data.subarray(row * 8, row * 8 + 8), ((row + 2) * 6 + 2) * 4);
    texture.needsUpdate = true;
    uploaded.update();
    assert.equal(calls.length, 1);
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].slice(2, 6), [2, 2, 2, 2]);
    assert.equal(patches[0][8], data);
    assert.equal(texture.userData.potreeReliefUpdates, undefined);
    uploaded.update();
    assert.equal(patches.length, 1, 'unchanged versions do not upload');
    new UploadTexture(gl, texture);
    assert.equal(calls.length, 2);
    assert.equal(calls[1][8], texture.image.data, 'context recreation retains all changed pixels');
});

test('pending atlas updates accumulate and stale revisions or changed dimensions fall back to a full upload', () => {
    const texture = new THREE.DataTexture(new Uint8Array(6 * 6 * 4), 6, 6);
    texture.userData = {};
    const { gl, calls, patches, UploadTexture } = uploader();
    const uploaded = new UploadTexture(gl, texture);
    const baseVersion = texture.version;
    texture.userData.potreeReliefUpdates = {
        baseVersion,
        rectangles: [
            { x: 0, y: 0, width: 2, height: 2, data: new Uint8Array(16).fill(10) },
            { x: 2, y: 0, width: 2, height: 2, data: new Uint8Array(16).fill(20) },
        ],
    };
    texture.needsUpdate = true;
    texture.needsUpdate = true;
    uploaded.update();
    assert.equal(calls.length, 1);
    assert.equal(patches.length, 2, 'both revisions reach the GPU');
    texture.userData.potreeReliefUpdates = { baseVersion, rectangles: [] };
    texture.needsUpdate = true;
    uploaded.update();
    assert.equal(
        calls.length,
        2,
        'a missed base revision must rebuild from the complete CPU mirror'
    );
    texture.userData.potreeReliefUpdates = { baseVersion: texture.version, rectangles: [] };
    texture.image = { width: 9, height: 6, data: new Uint8Array(9 * 6 * 4) };
    texture.needsUpdate = true;
    uploaded.update();
    assert.equal(calls.length, 3, 'changed storage dimensions require allocation');
});

test('reference updates upload the existing GPU texture exactly once per revision', () => {
    const grid = groundGrid();
    const texture = new THREE.DataTexture(grid.data, grid.width, grid.height);
    const { gl, calls, UploadTexture } = uploader();
    const uploaded = new UploadTexture(gl, texture);
    uploaded.update();
    assert.equal(calls.length, 1);
    const nextData = new Uint8Array(grid.data);
    texture.image = { data: nextData, width: grid.width, height: grid.height };
    texture.needsUpdate = true;
    uploaded.update();
    assert.equal(calls.length, 2);
    assert.equal(calls[1][8], nextData);
});
