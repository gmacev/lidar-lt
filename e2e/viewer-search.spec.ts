import { expect, test, type Page } from '@playwright/test';
import { GEOPORTAL_MAP_LABEL_SEARCH_URL } from '../src/common/config/geoportal';
import { CANONICAL_VIEWER_PATH, gotoMockedViewer, installMockViewer } from './support/viewer';

const searchInput = (page: Page) => page.getByRole('combobox', { name: 'Search this sector' });
const searchLabels = (page: Page) => page.getByTestId('viewer-search-labels');

async function cameraPosition(page: Page) {
    return page.evaluate(() => {
        const viewer = (
            window as unknown as {
                __mockPotreeViewer: {
                    scene: { view: { position: { x: number; y: number; z: number } } };
                };
            }
        ).__mockPotreeViewer;
        const { x, y, z } = viewer.scene.view.position;
        return { x, y, z };
    });
}

test('highlights names without moving, selects with Enter, and clears without moving back', async ({
    page,
}) => {
    await gotoMockedViewer(page);
    const before = await cameraPosition(page);
    await searchInput(page).fill('viln');
    await expect(page.getByRole('option')).toContainText('Vilnius');
    await expect(searchLabels(page)).toContainText('Vilnius');
    expect(await cameraPosition(page)).toEqual(before);
    await expect(page.getByTestId('viewer-map-labels-toggle')).toHaveAttribute(
        'data-active',
        'false'
    );
    await expect(page.getByTestId('viewer-map-attribution')).toBeVisible();

    await searchInput(page).press('Enter');
    await expect(page.getByTestId('viewer-search-results')).toBeHidden();
    const selected = await cameraPosition(page);
    expect(selected.x).toBeCloseTo(581456, 0);
    expect(selected.y).toBeCloseTo(6060682, 0);
    await searchInput(page).press('Escape');
    await expect(searchInput(page)).toHaveValue('');
    await expect(searchLabels(page)).toHaveCount(0);
    await expect(page.getByTestId('viewer-map-labels')).toHaveCount(0);
    await expect(page.getByTestId('viewer-map-attribution')).toBeHidden();
    expect(await cameraPosition(page)).toEqual(selected);
    expect(new URL(page.url()).searchParams.has('mk')).toBe(false);
});

test('clearing restores ordinary labels and reuses loaded names across searches and toggles', async ({
    page,
}) => {
    let requests = 0;
    page.on('request', (request) => {
        if (request.url() === GEOPORTAL_MAP_LABEL_SEARCH_URL) requests++;
    });
    await gotoMockedViewer(page);
    const toggle = page.getByTestId('viewer-map-labels-toggle');
    await toggle.click();
    await expect(page.getByTestId('viewer-map-labels')).toContainText('Vilnius');
    await searchInput(page).fill('vilnius');
    await expect(searchLabels(page)).toContainText('Vilnius');
    await expect(
        page.locator('[data-viewer-label-source="map"][data-viewer-label-id="gvdr:1"]')
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(page.getByTestId('viewer-map-labels')).toContainText('Vilnius');
    await toggle.click();
    await searchInput(page).fill('ignored cafe');
    await expect(page.getByRole('option')).toContainText('Ignored Cafe');
    await searchInput(page).fill('outside');
    await expect(page.getByTestId('viewer-search-results')).toContainText(
        'No matches in this sector.'
    );
    expect(requests).toBe(1);
});

test('coordinates create only a temporary pin, cleared by edits or the clear button', async ({
    page,
}) => {
    await gotoMockedViewer(page);
    await searchInput(page).fill('581500, 6060500');
    await expect(page.getByTestId('viewer-search-target')).toHaveCount(0);
    await searchInput(page).press('Enter');
    await expect(page.getByTestId('viewer-search-target')).toBeVisible();
    expect(await cameraPosition(page)).toMatchObject({ x: 581500, y: 6060500 });
    expect(new URL(page.url()).searchParams.has('mk')).toBe(false);
    await searchInput(page).fill('6060550, 581550');
    await expect(page.getByTestId('viewer-search-target')).toHaveCount(0);
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(page.getByTestId('viewer-search-target')).toBeVisible();
    const position = await cameraPosition(page);
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(page.getByTestId('viewer-search-target')).toHaveCount(0);
    expect(await cameraPosition(page)).toEqual(position);
});

test('failed name loading can be retried without changing the label toggle', async ({ page }) => {
    await installMockViewer(page);
    let fail = true;
    await page.route(GEOPORTAL_MAP_LABEL_SEARCH_URL, async (route) => {
        if (fail) await route.fulfill({ status: 503, body: '' });
        else await route.fallback();
    });
    await page.goto(CANONICAL_VIEWER_PATH);
    await searchInput(page).fill('vilnius');
    await expect(page.getByTestId('viewer-search-results')).toContainText(
        'Place names could not be loaded.'
    );
    fail = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('option')).toContainText('Vilnius');
    await expect(page.getByTestId('viewer-map-labels-toggle')).toHaveAttribute(
        'data-active',
        'false'
    );
});

test('search respects source coverage rather than the whole sector bounding box', async ({
    page,
}) => {
    await installMockViewer(page, {
        sourceManifest: {
            sourceFiles: [{ bounds: { minx: 581430, miny: 6060600, maxx: 581480, maxy: 6060700 } }],
        },
    });
    await page.goto(CANONICAL_VIEWER_PATH);
    await searchInput(page).fill('vilnius');
    await expect(page.getByRole('option')).toContainText('Vilnius');
    await searchInput(page).fill('neris');
    await expect(page.getByTestId('viewer-search-results')).toContainText(
        'No matches in this sector.'
    );
});

test('Escape clears the target after focus leaves the search field', async ({ page }) => {
    await gotoMockedViewer(page);
    await searchInput(page).fill('581500, 6060500');
    await searchInput(page).press('Enter');
    await expect(page.getByTestId('viewer-search-target')).toBeVisible();
    await searchInput(page).blur();
    await page.keyboard.press('Escape');
    await expect(searchInput(page)).toHaveValue('');
    await expect(page.getByTestId('viewer-search-target')).toHaveCount(0);
});

test('a late provider response cannot restore cleared results', async ({ page }) => {
    await installMockViewer(page);
    let release: () => void = () => {};
    const responseGate = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(GEOPORTAL_MAP_LABEL_SEARCH_URL, async (route) => {
        await responseGate;
        await route.fallback();
    });
    await page.goto(CANONICAL_VIEWER_PATH);
    const pending = page.waitForRequest(GEOPORTAL_MAP_LABEL_SEARCH_URL);
    await searchInput(page).fill('vilnius');
    await pending;
    await searchInput(page).press('Escape');
    release();
    await expect(searchInput(page)).toHaveValue('');
    await expect(page.getByTestId('viewer-search-results')).toHaveCount(0);
    await expect(searchLabels(page)).toHaveCount(0);
});

test('search paginates names, preserves duplicate names, and supports accent-insensitive tokens and keyboard selection', async ({
    page,
}) => {
    await installMockViewer(page);
    const offsets: number[] = [];
    await page.route(GEOPORTAL_MAP_LABEL_SEARCH_URL, async (route) => {
        const { from } = route.request().postDataJSON() as { from: number };
        offsets.push(from);
        const record = {
            namestatus: 'oficialus',
            localtype: 'Gyvenvietės',
            subtype: 'kaimas',
            LOCATIONX: 25.262998346412513,
            LOCATIONY: 54.675993041365494,
        };
        const records =
            from === 0
                ? Array.from({ length: 1000 }, (_, index) => ({
                      ...record,
                      objectid: `${index}`,
                      name: `Other ${index}`,
                  }))
                : [
                      { ...record, objectid: '1001', name: 'Ąžuolų slėnis' },
                      {
                          ...record,
                          objectid: '1002',
                          name: 'Ąžuolų slėnis',
                          LOCATIONX: 25.269138829765346,
                          LOCATIONY: 54.67698920493076,
                      },
                  ];
        await route.fulfill({ json: { hits: { hits: records.map((_source) => ({ _source })) } } });
    });
    await page.goto(CANONICAL_VIEWER_PATH);
    await searchInput(page).fill('slenis azuolu');
    await expect(page.getByRole('option')).toHaveCount(2);
    expect(offsets).toEqual([0, 1000]);
    await searchInput(page).press('ArrowDown');
    await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
    await searchInput(page).press('Enter');
    expect((await cameraPosition(page)).x).toBeGreaterThan(581800);
    await expect(page.getByTestId('viewer-search-results')).toBeHidden();
});
