import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLiveReliefGrid } from '../public/potree/workers/LocalReliefWorker.js';

test('live relief covers wide and close views from loaded ground without a target LOD', () => {
    const positions = [],
        classifications = [];
    for (let y = 0; y <= 2000; y += 4)
        for (let x = 0; x <= 2000; x += 4) {
            positions.push(x, y, 100 + Math.exp(-((x - 1000) ** 2 + (y - 1000) ** 2) / 144));
            classifications.push(2);
        }
    const nodes = [
        {
            positions: new Float32Array(positions),
            classifications: new Uint8Array(classifications),
            offset: [0, 0, 0],
        },
    ];
    for (const halfSpan of [1000, 100]) {
        const grid = buildLiveReliefGrid({
            nodes,
            sectorBounds: [0, 0, 2000, 2000],
            projection: [
                1 / halfSpan,
                0,
                0,
                0,
                0,
                1 / halfSpan,
                0,
                0,
                0,
                0,
                0,
                0,
                -1000 / halfSpan,
                -1000 / halfSpan,
                0,
                1,
            ],
        });
        assert.ok(grid);
        assert.ok(grid.width <= 1024 && grid.height <= 1024);
        const x = Math.round(
            ((1000 - grid.bounds[0]) / (grid.bounds[2] - grid.bounds[0])) * (grid.width - 1)
        );
        const y = Math.round(
            ((1000 - grid.bounds[1]) / (grid.bounds[3] - grid.bounds[1])) * (grid.height - 1)
        );
        const index = 4 * (y * grid.width + x);
        const residual =
            (grid.data[index] * 65536 + grid.data[index + 1] * 256 + grid.data[index + 2]) / 4096 -
            2048;
        assert.ok(residual > 0.1, 'the same mound remains raised at both zoom levels');
        assert.ok(grid.data[index + 3] > 0, 'wide views must have relief support');
        if (halfSpan === 100)
            assert.ok(
                grid.bounds[2] - grid.bounds[0] < 500,
                'close view is not diluted to whole-sector resolution'
            );
    }
    assert.equal(
        buildLiveReliefGrid({
            nodes: [
                { ...nodes[0], classifications: new Uint8Array(classifications.length).fill(5) },
            ],
            projection: new Array(16).fill(0),
            sectorBounds: [0, 0, 2000, 2000],
        }),
        null
    );
});
