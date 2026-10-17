import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../public/potree/potree.js', import.meta.url), 'utf8');
// Execute the scalar rejection predicates from the actual GLSL, independently
// comparing their choices with exhaustive sampling of every candidate.
const rejection = source.match(/if\(([^()\n]*fineScore[^()\n]*)\) continue;/);
const livePredicate = source.match(/if\((fine.y [!=<>]+ [0-9.]+) && localReliefReady/);
assert.ok(rejection && livePredicate);
const skip = new Function('tie', 'fineScore', `return ${rejection[1]};`);
const needsLive = new Function('fine', `return ${livePredicate[1]};`);

test('shader skips only candidates that exhaustive sampling would reject, including ties and NoData', () => {
    let seed = 123;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    let skipped = 0;
    for (let trial = 0; trial < 20000; trial++) {
        let best = -1,
            selected = -1,
            optimizedBest = -1,
            optimizedSelected = -1;
        for (let i = 0; i < 8; i++) {
            const tie = Math.round(random() * 10) / 10000;
            const support = i % 3 === 0 ? 1 : i % 5 === 0 ? 0 : random();
            const score = support - tie;
            if (score > best) {
                best = score;
                selected = i;
            }
            if (skip(tie, optimizedBest)) {
                skipped++;
                continue;
            }
            if (score > optimizedBest) {
                optimizedBest = score;
                optimizedSelected = i;
            }
        }
        assert.equal(optimizedSelected, selected);
        assert.equal(optimizedBest, best);
    }
    assert.ok(skipped > 10000, 'the shortcut must eliminate actual redundant candidates');
});

test('live texture is bypassed only when it has exactly zero contribution', () => {
    for (const support of [0, 0.00001, 0.1, 0.5, 0.999999, 1, 1.0000002]) {
        assert.equal(needsLive({ y: support }), support !== 1);
        if (!needsLive({ y: support })) {
            for (const live of [-1000, -0.5, 0, 0.5, 1000]) {
                const residual = 0.375;
                assert.equal(live * (1 - support) + residual * support, residual);
            }
        }
    }
});
