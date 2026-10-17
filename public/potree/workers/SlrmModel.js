/** RVT Simple LRM: square, unweighted mean, NaN-aware, edge replication.
 * Reference: EarthObservation/rvt-qgis rvt/vis.py mean_filter + slrm.
 * Input, rounded mean, and subtraction are float32, as in RVT.
 */
export function simpleLocalRelief(dem, width, height, radius) {
    if (width * height !== dem.length ||
        width < 1 ||
        height < 1 ||
        !Number.isInteger(radius) ||
        radius < 0) {
        throw new Error('Invalid SLRM grid or radius');
    }
    if (radius === 0) return Float32Array.from(dem, value => value - value);
    const stride = width + 2 * radius + 1;
    const rows = height + 2 * radius;
    const sums = new Float64Array(stride * (rows + 1));
    const counts = new Uint32Array(sums.length);
    for (let y = 0; y < rows; y++) {
        let sum = 0;
        let count = 0;
        const sy = Math.max(0, Math.min(height - 1, y - radius));
        for (let x = 0; x < stride - 1; x++) {
            const sx = Math.max(0, Math.min(width - 1, x - radius));
            const z = dem[sy * width + sx];
            if (Number.isFinite(z)) {
                sum += z;
                count++;
            }
            const i = (y + 1) * stride + x + 1;
            sums[i] = sums[i - stride] + sum;
            counts[i] = counts[i - stride] + count;
        }
    }
    const result = new Float32Array(dem.length);
    const size = 2 * radius + 1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const a = y * stride + x;
            const b = a + size;
            const c = (y + size) * stride + x;
            const d = c + size;
            const count = counts[d] - counts[b] - counts[c] + counts[a];
            const mean = Math.fround((sums[d] - sums[b] - sums[c] + sums[a]) / count);
            result[y * width + x] = dem[y * width + x] - mean;
        }
    }
    return result;
}
/** Average sampled ground elevations per cell; fill only short gaps.
 * IDW uses ORIGINAL occupied cells within 2 m, never an expanding fill frontier.
 * This DTM construction is an explicit approximation, separate from RVT SLRM.
 */
export function terrainGrid(sums, counts, width, height, gapRadius = 2) {
    const dem = new Float32Array(sums.length);
    for (let i = 0; i < dem.length; i++)
        dem[i] = counts[i] ? sums[i] / counts[i] : NaN;
    const filled = dem.slice();
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            if (counts[i])
                continue;
            let sum = 0, weight = 0, support = 0;
            const reach = Math.floor(gapRadius);
            for (let dy = -reach; dy <= reach; dy++) {
                for (let dx = -reach; dx <= reach; dx++) {
                    const d2 = dx * dx + dy * dy;
                    if (d2 === 0 ||
                        d2 > gapRadius * gapRadius ||
                        x + dx < 0 ||
                        x + dx >= width ||
                        y + dy < 0 ||
                        y + dy >= height)
                        continue;
                    const j = (y + dy) * width + x + dx;
                    if (!counts[j])
                        continue;
                    sum += dem[j] / d2;
                    weight += 1 / d2;
                    support++;
                }
            }
            if (support >= 3)
                filled[i] = sum / weight;
        }
    }
    return filled;
}
/** Byte texture avoids float-texture extension requirements. 1/4096 m steps.
 * Alpha marks NoData; RGB encodes the signed residual in metres.
 */
export function packResidual(residual) {
    const bytes = new Uint8Array(residual.length * 4);
    for (let i = 0; i < residual.length; i++) {
        const z = residual[i];
        if (!Number.isFinite(z) || z < -2048 || z >= 2048)
            continue;
        const value = Math.min(16777215, Math.round((z + 2048) * 4096));
        bytes[4 * i] = value >>> 16;
        bytes[4 * i + 1] = value >>> 8;
        bytes[4 * i + 2] = value;
        bytes[4 * i + 3] = 255;
    }
    return bytes;
}
