/**
 * Sheets / Inbox read + link append API.
 * GET /api/inbox, GET /api/sheets/jobs, GET /api/sheets/links, POST /api/sheets/links.
 */

import { Hono } from 'hono';
import { getRows, appendRow, ensureHeader, TAB_INBOX, TAB_JOBS, TAB_LINKS, HEADERS } from '../../services/sheets-store';

const app = new Hono();

function parseLimit(q: string | undefined, def: number, max: number): number {
    const n = parseInt(q || '', 10);
    if (Number.isNaN(n) || n < 1) return def;
    return Math.min(n, max);
}

// GET /api/inbox?limit=50
app.get('/api/inbox', async (c) => {
    try {
        const limit = parseLimit(c.req.query('limit'), 50, 500);
        const rows = await getRows(TAB_INBOX);
        const data = rows.length <= 1 ? [] : rows.slice(1);
        const items = data.slice(-limit).reverse();
        return c.json({ ok: true, items });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return c.json({ ok: false, error: msg, items: [] }, 500);
    }
});

// GET /api/jobs?limit=200
app.get('/api/jobs', async (c) => {
    try {
        const limit = parseLimit(c.req.query('limit'), 200, 1000);
        const rows = await getRows(TAB_JOBS);
        const data = rows.length <= 1 ? [] : rows.slice(1);
        const items = data.slice(-limit).reverse();
        return c.json({ ok: true, items });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return c.json({ ok: false, error: msg, items: [] }, 500);
    }
});

// GET /api/links?limit=200
app.get('/api/links', async (c) => {
    try {
        const limit = parseLimit(c.req.query('limit'), 200, 1000);
        const rows = await getRows(TAB_LINKS);
        const data = rows.length <= 1 ? [] : rows.slice(1);
        const items = data.slice(-limit).reverse();
        return c.json({ ok: true, items });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return c.json({ ok: false, error: msg, items: [] }, 500);
    }
});

// POST /api/links
app.post('/api/links', async (c) => {
    let body: { url?: string; source?: string; tags?: string } = {};
    try {
        body = await c.req.json();
    } catch {
        return c.json({ ok: false, error: 'Invalid JSON', items: [] }, 400);
    }
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url) return c.json({ ok: false, error: 'url is required', items: [] }, 400);
    const source = typeof body.source === 'string' ? body.source.trim() : 'api';
    const tags = typeof body.tags === 'string' ? body.tags.trim() : '';
    try {
        await ensureHeader(TAB_LINKS, HEADERS[TAB_LINKS]);
        await appendRow(TAB_LINKS, [
            new Date().toISOString(),
            source,
            url,
            '',
            '',
            tags,
            'New',
        ]);
        return c.json({ ok: true, items: [{ url, source, tags }] });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return c.json({ ok: false, error: msg, items: [] }, 500);
    }
});

export default app;
