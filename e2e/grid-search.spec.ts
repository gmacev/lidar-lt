import { expect, test } from '@playwright/test';

function isGeographicIndex(url: URL) {
    return url.pathname.endsWith('/gvdr-name-sector-index.json') && !url.searchParams.has('url');
}

test('keeps direct searches and clearing responsive while a place search is pending', async ({
    page,
}) => {
    await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
    const index = Promise.withResolvers<void>();
    await page.route(isGeographicIndex, async (route) => {
        await index.promise;
        await route.fulfill({ json: [['benchmark hamlet', ['76/32', '77/31']]] });
    });

    try {
        await page.goto('/');
        const search = page.getByLabel('Search for a sector or geographic object');
        const status = page.locator('.grid-map [role=status]');
        await Promise.all([
            page.waitForRequest((request) => isGeographicIndex(new URL(request.url()))),
            search.pressSequentially('Benchmark Hamlet'),
        ]);
        await expect(search).toHaveValue('Benchmark Hamlet');
        await expect(status).toHaveText('Searching…');

        await search.fill('54.687157, 25.279652');
        await expect(status).toHaveText('Found: 1 / 2741');

        const indexResponse = page.waitForResponse((response) =>
            isGeographicIndex(new URL(response.url()))
        );
        index.resolve();
        await indexResponse;
        await expect(status).toHaveText('Found: 1 / 2741');

        await search.fill('Benchmark Hamlet');
        await expect(status).toHaveText('Found: 2 / 2741');
        await page.getByRole('button', { name: 'Clear search' }).click();
        await expect(search).toBeEmpty();
        await expect(status).toHaveCount(0);
    } finally {
        index.resolve();
    }
});
