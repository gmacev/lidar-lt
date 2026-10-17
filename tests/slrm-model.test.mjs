import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('zero radius gives zero residual without filling NoData', () => {
    assert.deepEqual(
        simpleLocalRelief(new Float32Array([100, 101, NaN, 99]), 2, 2, 0),
        new Float32Array([0, 0, NaN, 0])
    );
});
import {
    simpleLocalRelief,
    terrainGrid,
    packResidual,
} from '../public/potree/workers/SlrmModel.js';
const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/slrm-rvt.json', import.meta.url), 'utf8')
);
for (const radius of [10, 20, 50]) {
    test(`matches actual RVT Python output at radius ${radius}, including NoData and replicated edges`, () => {
        const dem = Float32Array.from(fixture.dem, (v) => v ?? NaN);
        const before = dem.slice();
        const result = simpleLocalRelief(dem, fixture.width, fixture.height, radius);
        const expected = fixture.expected[radius];
        for (let i = 0; i < result.length; i++) {
            if (expected[i] === null) assert.ok(Number.isNaN(result[i]));
            else assert.equal(result[i], expected[i], `cell ${i}`);
        }
        assert.deepEqual(dem, before, 'input DEM is not modified');
    });
}
test('flat terrain and an interior tilted plane have zero residual', () => {
    assert.ok(
        simpleLocalRelief(new Float32Array(41 * 41).fill(100), 41, 41, 10).every((v) => v === 0)
    );
    const dem = Float32Array.from(
        { length: 81 * 81 },
        (_, i) => 100 + (i % 81) * 0.25 + Math.floor(i / 81) * 0.5
    );
    const result = simpleLocalRelief(dem, 81, 81, 20);
    assert.equal(result[40 * 81 + 40], 0);
});
test('a mound is positive and a trench negative without changing their heights', () => {
    const dem = new Float32Array(121 * 121).fill(120);
    dem[60 * 121 + 40] += 0.5;
    dem[60 * 121 + 80] -= 0.5;
    const result = simpleLocalRelief(dem, 121, 121, 10);
    assert.ok(result[60 * 121 + 40] > 0.49);
    assert.ok(result[60 * 121 + 80] < -0.49);
});
test('halo-buffered neighboring patches match the whole-grid result exactly', () => {
    const width = 244,
        height = 150,
        radius = 50;
    const dem = Float32Array.from(
        { length: width * height },
        (_, i) => 120 + (i % width) * 0.01 + Math.sin(i * 0.13) * 0.3
    );
    const whole = simpleLocalRelief(dem, width, height, radius);
    for (const startX of [0, 72]) {
        const tileWidth = 172;
        const tile = new Float32Array(tileWidth * height);
        for (let y = 0; y < height; y++)
            tile.set(
                dem.subarray(y * width + startX, y * width + startX + tileWidth),
                y * tileWidth
            );
        const result = simpleLocalRelief(tile, tileWidth, height, radius);
        for (let y = radius; y < height - radius; y++)
            for (let x = radius; x < tileWidth - radius; x++) {
                assert.equal(result[y * tileWidth + x], whole[y * width + x + startX]);
            }
    }
});
test('bounded gap filling uses original samples, preserves observations and leaves large holes', () => {
    const sums = new Float64Array(25 * 25);
    const counts = new Uint32Array(sums.length);
    for (const [x, y] of [
        [10, 10],
        [12, 10],
        [11, 9],
    ]) {
        sums[y * 25 + x] = 120;
        counts[y * 25 + x] = 1;
    }
    const dem = terrainGrid(sums, counts, 25, 25);
    assert.equal(dem[10 * 25 + 10], 120);
    assert.equal(dem[10 * 25 + 11], 120);
    assert.ok(Number.isNaN(dem[10 * 25 + 15]));
    assert.ok(Number.isNaN(dem[0]));
});
test('byte residual texture round trips within 0.123 mm and preserves missing cells', () => {
    const values = new Float32Array([-2048, -2, -0.123456, 0, 0.1, 2, 2047.9999, NaN, 3000]);
    const bytes = packResidual(values);
    for (let i = 0; i < 7; i++) {
        const decoded =
            (bytes[4 * i] * 65536 + bytes[4 * i + 1] * 256 + bytes[4 * i + 2]) / 4096 - 2048;
        assert.ok(Math.abs(decoded - values[i]) <= 1 / 8192);
        assert.equal(bytes[4 * i + 3], 255);
    }
    assert.equal(bytes[31], 0);
    assert.equal(bytes[35], 0);
});
