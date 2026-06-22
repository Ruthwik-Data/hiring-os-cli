import { randomBytes } from 'crypto';
import { Hono } from 'hono';
import { config } from '../../config/env.js';
import { log } from '../../lib/logging.js';

/** In-memory session store. Cleared on server restart (intentional for a personal tool). */
const activeSessions = new Set<string>();

/** Returns true if the token is valid, or if auth is disabled (no password configured). */
export function isValidToken(token: string): boolean {
    if (!config.authPassword) return true;
    return activeSessions.has(token);
}

const app = new Hono();

// POST /api/auth/login
app.post('/api/auth/login', async (c) => {
    if (!config.authPassword) {
        // Auth is disabled — return a no-op token so the frontend still works
        return c.json({ token: 'no-auth', authEnabled: false });
    }

    let body: { password?: string };
    try {
        body = await c.req.json();
    } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
    }

    if (!body.password || body.password !== config.authPassword) {
        log('WARN', '[AUTH] Failed login attempt');
        return c.json({ error: 'Invalid password' }, 401);
    }

    const token = randomBytes(32).toString('hex');
    activeSessions.add(token);
    log('INFO', '[AUTH] New session created');
    return c.json({ token, authEnabled: true });
});

// POST /api/auth/logout
app.post('/api/auth/logout', (c) => {
    const auth = c.req.header('Authorization') || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    activeSessions.delete(token);
    return c.json({ ok: true });
});

// GET /api/auth/status — lets the frontend check if auth is enabled
app.get('/api/auth/status', (c) => {
    return c.json({ authEnabled: !!config.authPassword });
});

export default app;
