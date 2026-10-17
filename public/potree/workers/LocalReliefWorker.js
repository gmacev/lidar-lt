import { terrainGrid, simpleLocalRelief, packResidual } from './SlrmModel.js';

// Project loaded ground points to find the visible extent and preserve a filter halo.
export function buildLiveReliefGrid({ nodes, projection, sectorBounds, radius = 10 }) {
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { positions, classifications, offset } of nodes) {
        for (let i = 0; i < classifications.length; i++) {
            if (classifications[i] !== 2) continue;
            const x = positions[3 * i] + offset[0], y = positions[3 * i + 1] + offset[1], z = positions[3 * i + 2] + offset[2];
            const p = projection;
            const w = p[3] * x + p[7] * y + p[11] * z + p[15];
            const sx = p[0] * x + p[4] * y + p[8] * z + p[12];
            const sy = p[1] * x + p[5] * y + p[9] * z + p[13];
            const sz = p[2] * x + p[6] * y + p[10] * z + p[14];
            if (!Number.isFinite(x + y + z + w) || w <= 0 || Math.abs(sx) > w || Math.abs(sy) > w || Math.abs(sz) > w) continue;
            bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
            bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
        }
    }
    if (!Number.isFinite(bounds[0])) return null;
    const cellSize = Math.max(2, 2 ** Math.ceil(Math.log2(Math.max(bounds[2] - bounds[0] + 200, bounds[3] - bounds[1] + 200) / 1000)));
    for (let i = 0; i < 4; i++) bounds[i] = i < 2
        ? Math.max(sectorBounds[i], Math.floor((bounds[i] - 100) / cellSize) * cellSize)
        : Math.min(sectorBounds[i], Math.ceil((bounds[i] + 100) / cellSize) * cellSize);
    return buildSlrmGrid({ nodes, bounds, cellSize, radius });
}


// Cell-average DEM minus the RVT square mean; output is packed signed metres.
export function buildSlrmGrid({ nodes, bounds, cellSize = 2, radius = 10 }) {
    const cell = Math.max(cellSize, (bounds[2] - bounds[0]) / 1023, (bounds[3] - bounds[1]) / 1023);
    const width = Math.ceil((bounds[2] - bounds[0]) / cell) + 1;
    const height = Math.ceil((bounds[3] - bounds[1]) / cell) + 1;
    const sums = new Float64Array(width * height), counts = new Uint32Array(sums.length);
    let samples = 0;
    for (const { positions, classifications, offset } of nodes) {
        for (let i = 0; i < classifications.length; i++) {
            if (classifications[i] !== 2) continue;
            const x = positions[3 * i] + offset[0], y = positions[3 * i + 1] + offset[1], z = positions[3 * i + 2] + offset[2];
            if (!Number.isFinite(x + y + z) || x < bounds[0] || y < bounds[1] || x > bounds[2] || y > bounds[3]) continue;
            const index = Math.floor((y - bounds[1]) / cell) * width + Math.floor((x - bounds[0]) / cell);
            sums[index] += z;
            counts[index]++;
            samples++;
        }
    }
    if (!samples) return null;
    const dem = terrainGrid(sums, counts, width, height, 2 / cell);
    const residual = simpleLocalRelief(dem, width, height, radius === 0 ? 0 : Math.max(1, Math.round(radius / cell)));
    return { data: packResidual(residual), width, height,
        bounds: [bounds[0], bounds[1], bounds[0] + (width - 1) * cell, bounds[1] + (height - 1) * cell] };
}


if (typeof self !== 'undefined') {
    self.onmessage = ({ data }) => {
        const result = data.type === 'live' ? buildLiveReliefGrid(data) : data.type === 'detail' ? buildSlrmGrid(data) : null;
        self.postMessage(result, result ? [result.data.buffer] : []);
    };
}
