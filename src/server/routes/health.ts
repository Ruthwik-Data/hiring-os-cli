import { Hono } from 'hono';
import { config } from '../../config/env.js';

const app = new Hono();

// GET /api/health/env
app.get('/api/health/env', (c) => {
    return c.json({
        serper_api_key: !!config.serperApiKey,
        sheets_id: !!config.googleSheetId,
        service_account_json: !!config.googleServiceAccountJson || !!config.googleServiceAccountFile
    });
});

// GET /api/health/serper
app.get('/api/health/serper', async (c) => {
    const apiKey = config.serperApiKey;

    if (!apiKey) {
        return c.json({ ok: false, status: 400, error: 'Missing key', hint: 'Check serper_api_key in /api/health/env' }, 400);
    }

    const q = '"product manager" OR "senior product manager" OR "ai product manager"';

    try {
        const res = await fetch(`https://google.serper.dev/search`, {
            method: 'POST',
            headers: {
                'X-API-KEY': apiKey,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ q, num: 1 }),
            signal: AbortSignal.timeout(10000),
        });

        if (!res.ok) {
            let errBody: any = {};
            let hint = 'Unknown error';
            try {
                errBody = await res.json();
                const msg = errBody?.message || '';
                if (msg.includes('Unauthorized')) hint = 'UNAUTHORIZED: Check API key validity';
                else if (msg.includes('Credit balance')) hint = 'QUOTA: Insufficient credit balance';
            } catch {
                const text = await res.text().catch(() => res.statusText);
                errBody = { raw: text };
            }
            return c.json({ ok: false, status: res.status, error: errBody, hint }, res.status as any);
        }

        const data = await res.json() as any;
        const items = data.organic || [];
        const sampleTitles = items.map((i: any) => i.title).slice(0, 3);
        const totalResults = items.length;

        return c.json({ ok: true, totalResults, sampleTitles });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return c.json({ ok: false, status: 500, error: msg, hint: 'Network or timeout error' }, 500);
    }
});

export default app;
