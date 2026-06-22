import { createMiddleware } from 'hono/factory';
import { isValidToken } from '../routes/auth.js';
import { config } from '../../config/env.js';

/** Routes that are always public, regardless of auth config. */
const PUBLIC_PREFIXES = ['/api/auth/', '/api/health/'];

/**
 * Bearer-token auth middleware.
 *
 * Enabled only when TINYCLAW_PASSWORD is set. All routes except auth and
 * health endpoints require a valid Bearer token in the Authorization header.
 */
export const authMiddleware = createMiddleware(async (c, next) => {
    if (!config.authPassword) return next();

    const path = new URL(c.req.url).pathname;
    if (PUBLIC_PREFIXES.some((prefix) => path.startsWith(prefix))) {
        return next();
    }

    const auth = c.req.header('Authorization') || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();

    if (!isValidToken(token)) {
        return c.json({ error: 'Unauthorized' }, 401);
    }

    return next();
});
