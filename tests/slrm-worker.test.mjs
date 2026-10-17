import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSlrmGrid, buildLiveReliefGrid } from '../public/potree/workers/LocalReliefWorker.js';
import { packResidual, simpleLocalRelief } from '../public/potree/workers/SlrmModel.js';

test('loaded-node worker uses the RVT SLRM operator and metre radius at both slider extremes', () => {
    const positions = [],
        classifications = [],
        dem = new Float32Array(81 * 81);
    for (let y = 0; y <= 80; y++)
        for (let x = 0; x <= 80; x++) {
            const z = Math.fround(100 + x * 0.02 + Math.sin(x / 6) * Math.cos(y / 8));
            dem[y * 81 + x] = z;
            positions.push(x * 2, y * 2, z);
            classifications.push(2);
        }
    const nodes = [
        {
            positions: new Float32Array(positions),
            classifications: new Uint8Array(classifications),
            offset: [0, 0, 0],
        },
    ];
    for (const radius of [0, 10, 20, 50]) {
        const result = buildSlrmGrid({ nodes, bounds: [0, 0, 160, 160], cellSize: 2, radius });
        assert.deepEqual(result.data, packResidual(simpleLocalRelief(dem, 81, 81, radius / 2)));
        const live = buildLiveReliefGrid({
            nodes,
            radius,
            sectorBounds: [0, 0, 160, 160],
            projection: [1 / 80, 0, 0, 0, 0, 1 / 80, 0, 0, 0, 0, 0, 0, -1, -1, 0, 1],
        });
        assert.deepEqual(
            live.data,
            result.data,
            'live and regional loading paths must use the same SLRM colors'
        );
    }
});

test('SLRM worker ignores nonground elevations and leaves unsupported cells as NoData', () => {
    const result = buildSlrmGrid({
        nodes: [
            {
                positions: new Float32Array([10, 10, 100, 10, 10, 110, 10, 10, 900]),
                classifications: new Uint8Array([2, 2, 5]),
                offset: [0, 0, 0],
            },
        ],
        bounds: [0, 0, 40, 40],
        radius: 20,
    });
    assert.equal(result.data[3], 0);
    const i = 4 * (5 * result.width + 5);
    assert.equal(result.data[i + 3], 255);
    assert.equal(
        (result.data[i] * 65536 + result.data[i + 1] * 256 + result.data[i + 2]) / 4096 - 2048,
        0
    );
});
