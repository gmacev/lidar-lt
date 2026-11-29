import { expect, test } from '@playwright/test';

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
    const sectorLink = page.locator('[data-sector-id="76_32"] path');
    const results = await sectorLink.evaluate((element) => {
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
    });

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

test('preserves map drag and wheel interactions through the link layer', async ({ page }) => {
    const sectorPath = page.locator('[data-sector-id="76_32"] path');
    const initialPath = await sectorPath.getAttribute('d');
    const box = await sectorPath.boundingBox();
    if (!box) throw new Error('Expected the test sector to be visible');

    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 60, startY + 30, { steps: 5 });
    await page.mouse.up();

    await expect(page).toHaveURL('/');
    await expect.poll(() => sectorPath.getAttribute('d')).not.toBe(initialPath);

    const draggedPath = await sectorPath.getAttribute('d');
    await sectorPath.hover();
    await page.mouse.wheel(0, -300);
    await expect.poll(() => sectorPath.getAttribute('d')).not.toBe(draggedPath);
    await expect(page).toHaveURL('/');
});
