import { expect, test, type Locator, type Page } from '@playwright/test';

async function expectSectorUnderPointer(page: Page, path: Locator) {
    const label = page.getByText('SECTOR ID: 76/32', { exact: true });
    await page.mouse.move(0, 0);
    await expect(label).toBeHidden();
    // The SVG links can mount before MapLibre's worker has rendered the grid.
    await expect(async () => {
        await page.mouse.move(0, 0);
        await path.hover({ timeout: 1000 });
        await expect(label).toBeVisible({ timeout: 300 });
    }).toPass({ timeout: 10000 });
}

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('i18nextLng', 'en');
    });
    await page.goto('/');
});

test('renders sectors as genuine links with canonical viewer URLs', async ({ page }) => {
    const sectorLink = page.locator('[data-sector-id="76_32"]');

    await expect(sectorLink).toHaveCount(1);
    await expect(sectorLink).toHaveAttribute('href', /\/viewer\/76_32\?sectorName=/);
    await expect(sectorLink).toHaveAttribute('aria-label', /Open sector .+, 76\/32/);
    await expect(sectorLink.locator('path')).toHaveAttribute('d', /^M/);

    const elementIdentity = await sectorLink.evaluate((element) => ({
        tagName: element.tagName,
        namespace: element.namespaceURI,
    }));
    expect(elementIdentity).toEqual({
        tagName: 'a',
        namespace: 'http://www.w3.org/2000/svg',
    });

    const contextMenuEvent = await sectorLink.evaluate((element) => {
        const event = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
        });
        return {
            dispatched: element.dispatchEvent(event),
            defaultPrevented: event.defaultPrevented,
        };
    });
    expect(contextMenuEvent).toEqual({ dispatched: true, defaultPrevented: false });
});

test('leaves middle, Ctrl, and Cmd clicks to the browser', async ({ page }) => {
    const selector = '[data-sector-id="76_32"] path';
    await page.locator(selector).waitFor({ state: 'attached' });
    const results = await page.evaluate((selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error('Expected an attached sector path');

        let openCalls = 0;
        const originalOpen = window.open.bind(window);
        window.open = () => {
            openCalls += 1;
            return null;
        };

        try {
            const gestures = [
                ['auxclick', { button: 1 }],
                ['click', { ctrlKey: true }],
                ['click', { metaKey: true }],
            ] as const;
            const defaultPrevented = gestures.map(([type, options]) => {
                const click = new MouseEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    ...options,
                });
                let preventedByApp: boolean | undefined;
                const observeClick = (event: MouseEvent) => {
                    preventedByApp = event.defaultPrevented;
                    // Observe the app's decision before suppressing the actual tab in this test.
                    event.preventDefault();
                };
                window.addEventListener(type, observeClick, { once: true });
                try {
                    element.dispatchEvent(click);
                } finally {
                    window.removeEventListener(type, observeClick);
                }
                return preventedByApp;
            });
            return { defaultPrevented, openCalls };
        } finally {
            window.open = originalOpen;
        }
    }, selector);

    expect(results).toEqual({ defaultPrevented: [false, false, false], openCalls: 0 });
    await expect(page).toHaveURL('/');
});

test('keeps ordinary clicks as client-side navigation', async ({ page }) => {
    const documentLoads = await page.evaluate(
        () => performance.getEntriesByType('navigation').length
    );
    await page.locator('[data-sector-id="76_32"]').click();

    await expect(page).toHaveURL(/\/viewer\/76_32\?sectorName=/);
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(
        documentLoads
    );
});

test('opens a focused sector with Enter', async ({ page }) => {
    const link = page.getByRole('link', { name: /Open sector .+, 76\/32/ });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/viewer\/76_32\?sectorName=/);
});

test('keeps nearby links through zoom and restores distant links at the overview', async ({
    page,
}) => {
    const localPath = page.locator('[data-sector-id="76_32"] path');
    const distantLink = page.locator('[data-sector-id="49_51"]');
    await expect(distantLink).toHaveCount(1);
    const distantHref = await distantLink.getAttribute('href');
    await expectSectorUnderPointer(page, localPath);

    for (let i = 0; i < 4; i++) {
        await page.mouse.wheel(0, -900);
        // Deliver separate wheel ticks rather than one coalesced wheel event.
        await page.waitForTimeout(65);
    }

    await expect(distantLink).toHaveCount(0);
    await localPath.hover();

    await page.getByRole('button', { name: /reset to the initial view/i }).click();
    await expect(distantLink).toHaveAttribute('href', distantHref ?? '');
    await localPath.hover();
});

test('preserves map drag and wheel interactions through the link layer', async ({ page }) => {
    const sectorPath = page.locator('[data-sector-id="76_32"] path');
    await expectSectorUnderPointer(page, sectorPath);
    const box = await sectorPath.boundingBox();
    if (!box) throw new Error('Expected the test sector to be visible');

    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 60, startY + 30, { steps: 5 });
    await page.mouse.up();

    await expect(page).toHaveURL('/');
    await expectSectorUnderPointer(page, sectorPath);
    const draggedBox = await sectorPath.boundingBox();
    expect(draggedBox?.x).toBeGreaterThan(box.x + 20);

    await page.mouse.wheel(0, -300);
    await expect
        .poll(async () => (await sectorPath.boundingBox())?.width ?? 0)
        .toBeGreaterThan((draggedBox?.width ?? 0) + 1);
    await expectSectorUnderPointer(page, sectorPath);
    await expect(page).toHaveURL('/');
});

test('keeps link hit targets aligned when the map tilts and resets', async ({ page }) => {
    const sectorPath = page.locator('[data-sector-id="76_32"] path');
    await expectSectorUnderPointer(page, sectorPath);
    const initialBox = await sectorPath.boundingBox();
    const canvas = await page.locator('.maplibregl-canvas').boundingBox();
    if (!initialBox || !canvas) throw new Error('Expected the map and sector to be visible');

    const x = canvas.x + canvas.width / 2;
    const y = canvas.y + canvas.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(x, y - 60, { steps: 8 });
    await page.mouse.up({ button: 'right' });

    await expect
        .poll(async () => {
            const box = await sectorPath.boundingBox();
            return box !== null && Math.abs(box.y - initialBox.y) > 2;
        })
        .toBe(true);
    await expectSectorUnderPointer(page, sectorPath);

    await page.getByRole('button', { name: /reset to the initial view/i }).click();
    await expect.poll(async () => (await sectorPath.boundingBox())?.y).toBeCloseTo(initialBox.y, 0);
    await expectSectorUnderPointer(page, sectorPath);
    await sectorPath.click();
    await expect(page).toHaveURL(/\/viewer\/76_32\?sectorName=/);
});
