import assert from 'node:assert/strict';
import test from 'node:test';
import { ViewerStateSchema } from '../src/features/Viewer/config/viewerConfig';
import {
    pickViewerDisplaySettings,
    replaceViewerDisplaySettings,
} from '../src/features/Viewer/utils/viewerDisplaySettings';

test('obsolete strength links cannot alter automatic relief', () => {
    const settings = ViewerStateSchema.parse({ colorMode: 'local-relief', lrStrength: '2' });
    assert.deepEqual(settings, { colorMode: 'local-relief' });
});

test('relief URL parameters and presets retain both sliders and clamp unsupported ranges', () => {
    const settings = pickViewerDisplaySettings(
        ViewerStateSchema.parse({
            colorMode: 'local-relief',
            ep: 'grayscale',
            lrStrength: 1.5,
            lrRadius: 200,
            lrRange: 10,
        })
    );
    assert.deepEqual(settings, {
        colorMode: 'local-relief',
        ep: 'grayscale',
        lrRadius: 50,
        lrRange: 2,
    });
});

test('local relief and slider values survive URL serialization and reload', () => {
    const search = new URLSearchParams(
        'colorMode=local-relief&lrRadius=35&lrRange=0.25&x=487426.726'
    );
    const state = ViewerStateSchema.parse(Object.fromEntries(search));
    const settings = pickViewerDisplaySettings(state);
    assert.deepEqual(settings, { colorMode: 'local-relief', lrRadius: 35, lrRange: 0.25 });
    const serialized = new URLSearchParams(
        Object.entries(settings).map(([key, value]) => [key, String(value)])
    );
    assert.deepEqual(
        pickViewerDisplaySettings(ViewerStateSchema.parse(Object.fromEntries(serialized))),
        settings
    );
});

test('invalid or absent relief values use defaults without rejecting viewer links', () => {
    const invalid = ViewerStateSchema.parse({ lrRadius: 'nope', lrRange: 'Infinity' });
    assert.equal(invalid.lrRadius, undefined);
    assert.equal(invalid.lrRange, undefined);
    const missing = ViewerStateSchema.parse({ colorMode: 'local-relief' });
    assert.equal(missing.lrRadius ?? 10, 10);
    assert.equal(missing.lrRange ?? 0.5, 0.5);
    const clamped = ViewerStateSchema.parse({ lrRadius: '10.7', lrRange: '-4' });
    assert.equal(clamped.lrRadius, 11);
    assert.equal(clamped.lrRange, 0.1);
    assert.equal(ViewerStateSchema.parse({ lrRadius: '0' }).lrRadius, 0);
    assert.equal(ViewerStateSchema.parse({ lrRadius: '-1' }).lrRadius, 0);
});

test('preset replacement clears old relief URL values while preserving camera position', () => {
    const state = ViewerStateSchema.parse({
        x: 487426,
        colorMode: 'local-relief',
        lrRadius: 35,
        lrRange: 0.25,
    });
    const cleared = replaceViewerDisplaySettings(state, { colorMode: 'elevation' });
    assert.equal(cleared.x, 487426);
    assert.equal(cleared.colorMode, 'elevation');
    assert.equal(cleared.lrRadius, undefined);
    assert.equal(cleared.lrRange, undefined);
    const restored = replaceViewerDisplaySettings(state, {
        colorMode: 'local-relief',
        lrRadius: 10,
        lrRange: 0.5,
    });
    assert.equal(restored.x, 487426);
    assert.equal(restored.colorMode, 'local-relief');
    assert.equal(restored.lrRadius, 10);
    assert.equal(restored.lrRange, 0.5);
});
