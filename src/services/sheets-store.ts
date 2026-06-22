/**
 * Google Sheets store: read/append/ensure header.
 * Env: GOOGLE_SHEETS_ID, GOOGLE_SERVICE_ACCOUNT_JSON (string) OR GOOGLE_SERVICE_ACCOUNT_FILE (path).
 * No new dependencies.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const BASE = (id: string) => `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;

type ServiceAccount = { client_email: string; private_key: string };

// TAB_JOBS resolves to GOOGLE_SHEET_TAB_DAILY env var ("Daily Search Results") to match what the PM Jobs dashboard reads.
export const TAB_JOBS = config.googleSheetTabJobs || 'Daily Search Results';
export const TAB_INBOX = 'Inbox';
export const TAB_LINKS = 'Links';
export const TAB_LEARNING = 'Learning';

// Jobs header matches the 17-column schema expected by the PM Jobs dashboard (tinyoffice/src/app/api/jobs/route.ts).
// Columns: A=Timestamp, B=Title, C=Company, D=Location, E=CreatedDate, F=Source, G=URL, H=Snippet,
//          I=Status, J=Notes, K=ResumeUsed, L=FollowUpDate, M=LastUpdated, N=MatchedQuery,
//          O=VisaStatus, P=VisaReason, Q=RejectionReason
const JOBS_HEADER = ['Timestamp', 'Title', 'Company', 'Location', 'CreatedDate', 'Source', 'URL', 'Snippet', 'Status', 'Notes', 'ResumeUsed', 'FollowUpDate', 'LastUpdated', 'MatchedQuery', 'VisaStatus', 'VisaReason', 'RejectionReason'];

export const HEADERS: Record<string, string[]> = {
    [TAB_JOBS]: JOBS_HEADER,
    [TAB_INBOX]: ['Timestamp', 'Channel', 'SenderId', 'SenderName', 'Text', 'MessageId'],
    [TAB_LINKS]: ['Timestamp', 'Source', 'URL', 'Title', 'Summary', 'Tags', 'Status'],
    [TAB_LEARNING]: ['Timestamp', 'PromptType', 'Prompt', 'TranscriptOrText', 'Score', 'Feedback', 'Model', 'Mode'],
};

function loadServiceAccount(): ServiceAccount | null {
    try {
        const raw = config.googleServiceAccountJson
            || (config.googleServiceAccountFile ? fs.readFileSync(config.googleServiceAccountFile, 'utf8') : null);
        if (!raw) return null;
        const data = JSON.parse(raw) as ServiceAccount;
        if (data.client_email && data.private_key) return data;
    } catch { /* ignore */ }
    return null;
}

function base64UrlEncode(buf: Buffer): string {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function createJwt(sa: ServiceAccount): string {
    const header = { alg: 'RS256', typ: 'JWT' };
    const now = Math.floor(Date.now() / 1000);
    const payload = { iss: sa.client_email, scope: SHEETS_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 };
    const headerB64 = base64UrlEncode(Buffer.from(JSON.stringify(header)));
    const payloadB64 = base64UrlEncode(Buffer.from(JSON.stringify(payload)));
    const signingInput = `${headerB64}.${payloadB64}`;
    const sig = crypto.createSign('RSA-SHA256').update(signingInput).sign(sa.private_key);
    return `${signingInput}.${base64UrlEncode(sig)}`;
}

async function getAccessToken(sa: ServiceAccount): Promise<string> {
    const res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: createJwt(sa),
        }).toString(),
    });
    if (!res.ok) throw new Error(`Token ${res.status}`);
    const data = (await res.json()) as { access_token?: string };
    if (!data.access_token) throw new Error('No access_token');
    return data.access_token;
}

function getSheetId(): string | null {
    return config.googleSheetId || null;
}

const MOCK_DB_PATH = path.join(process.env.HOME || '', '.tinyclaw', 'mock-sheets.json');

function loadMockDb(): Record<string, string[][]> {
    try {
        if (!fs.existsSync(MOCK_DB_PATH)) fs.writeFileSync(MOCK_DB_PATH, JSON.stringify({}));
        return JSON.parse(fs.readFileSync(MOCK_DB_PATH, 'utf8'));
    } catch {
        return {};
    }
}

function saveMockDb(data: Record<string, string[][]>) {
    fs.writeFileSync(MOCK_DB_PATH, JSON.stringify(data, null, 2));
}

async function withToken<T>(tabName: string | null, fn: (token: string) => Promise<T>): Promise<T> {
    const sheetId = getSheetId();
    const sa = loadServiceAccount();
    if (!sheetId || !sa) {
        // Mock fallback when provably unavailable
        if (tabName !== null) {
            return fn({ __mock__: true, tabName } as any);
        }
        throw new Error('Missing GOOGLE_SHEETS_ID or service account');
    }
    const token = await getAccessToken(sa);
    return fn(token);
}

/**
 * Get rows from a tab. rangeA1 defaults to "{tabName}!A:Z".
 * Returns array of rows (each row is string[]). Empty tab returns [].
 */
export async function getRows(tabName: string, rangeA1?: string): Promise<string[][]> {
    try {
        return await withToken(tabName, async (token) => {
            if ((token as any).__mock__) {
                const db = loadMockDb();
                return db[tabName] || [];
            }
            const sheetId = getSheetId()!;
            const range = rangeA1 || `${tabName}!A:Z`;
            const url = `${BASE(sheetId)}/values/${encodeURIComponent(range)}`;
            const res = await fetch(url, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!res.ok) {
                const t = await res.text();
                throw new Error(`Sheets get ${res.status}: ${t.slice(0, 150)}`);
            }
            const data = (await res.json()) as { values?: string[][] };
            return data.values || [];
        });
    } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
    }
}

/**
 * Append one row to a tab. Values can be string or number.
 */
export async function appendRow(tabName: string, row: (string | number)[]): Promise<void> {
    try {
        await withToken(tabName, async (token) => {
            if ((token as any).__mock__) {
                const db = loadMockDb();
                if (!db[tabName]) db[tabName] = [HEADERS[tabName] || []];
                db[tabName].push(row.map(String));
                saveMockDb(db);
                return;
            }
            const sheetId = getSheetId()!;
            const range = `${tabName}!A:Z`;
            const url = `${BASE(sheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`;
            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ values: [row.map(String)] }),
            });
            if (!res.ok) {
                const t = await res.text();
                throw new Error(`Sheets append ${res.status}: ${t.slice(0, 150)}`);
            }
        });
    } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
    }
}

/**
 * Best-effort: if first row is empty or does not match header, update row 1 to header.
 */
export async function ensureHeader(tabName: string, header: string[]): Promise<void> {
    try {
        await withToken(tabName, async (token) => {
            if ((token as any).__mock__) {
                const db = loadMockDb();
                if (!db[tabName] || db[tabName].length === 0) {
                    db[tabName] = [header];
                    saveMockDb(db);
                }
                return;
            }
            const sheetId = getSheetId()!;
            const range = `${tabName}!A1:${String.fromCharCode(65 + header.length - 1)}1`;
            const getUrl = `${BASE(sheetId)}/values/${encodeURIComponent(range)}`;
            const getRes = await fetch(getUrl, { headers: { 'Authorization': `Bearer ${token}` } });
            if (!getRes.ok) {
                const t = await getRes.text();
                throw new Error(`Sheets get ${getRes.status}: ${t.slice(0, 100)}`);
            }
            const data = (await getRes.json()) as { values?: string[][] };
            const firstRow = (data.values && data.values[0]) || [];
            const match = firstRow.length >= header.length && header.every((h, i) => (firstRow[i] || '').trim() === h);
            if (match && firstRow.length > 0) return;

            const putUrl = `${BASE(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
            const putRes = await fetch(putUrl, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ values: [header] }),
            });
            if (!putRes.ok) {
                const t = await putRes.text();
                throw new Error(`Sheets update ${putRes.status}: ${t.slice(0, 100)}`);
            }
        });
    } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
    }
}

/**
 * Ensures a sheet tab exists. Creates it (with header) if missing.
 * Safe to call multiple times — no-op if tab already exists.
 */
export async function ensureTabExists(tabName: string, header: string[]): Promise<void> {
    try {
        await withToken(null, async (token) => {
            if ((token as any).__mock__) {
                const db = loadMockDb();
                if (!db[tabName]) { db[tabName] = [header]; saveMockDb(db); }
                return;
            }
            const sheetId = getSheetId()!;
            // 1. Check if tab exists
            const metaRes = await fetch(BASE(sheetId), {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!metaRes.ok) {
                const t = await metaRes.text();
                throw new Error(`Sheets meta ${metaRes.status}: ${t.slice(0, 100)}`);
            }
            const meta = (await metaRes.json()) as { sheets?: { properties?: { title?: string } }[] };
            const exists = (meta.sheets || []).some(s => s.properties?.title === tabName);
            if (!exists) {
                // 2. Create tab
                const addRes = await fetch(`${BASE(sheetId)}:batchUpdate`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tabName } } }] }),
                });
                if (!addRes.ok) {
                    const t = await addRes.text();
                    throw new Error(`Sheets addSheet ${addRes.status}: ${t.slice(0, 100)}`);
                }
                // 3. Write header row
                const range = `${tabName}!A1:${String.fromCharCode(65 + header.length - 1)}1`;
                const putUrl = `${BASE(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
                await fetch(putUrl, {
                    method: 'PUT',
                    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ values: [header] }),
                });
            }
        });
    } catch (err) {
        // Non-fatal: log and continue — messages may still be empty but app won't crash
        console.warn(`[sheets] ensureTabExists(${tabName}) failed:`, err instanceof Error ? err.message : err);
    }
}

/**
 * Updates a specific column for a row identified by URL (Key column index 9)
 */
export async function updateJobFieldByUrl(url: string, colIndex: number, value: string): Promise<boolean> {
    try {
        return await withToken(TAB_JOBS, async (token) => {
            if ((token as any).__mock__) {
                const db = loadMockDb();
                const jobs = db[TAB_JOBS] || [];
                const idx = jobs.findIndex(r => r[6] === url || r[9] === url);
                if (idx > 0) {
                    jobs[idx][colIndex] = value;
                    saveMockDb(db);
                    return true;
                }
                return false;
            }

            const rows = await getRows(TAB_JOBS);
            const rowIdx = rows.findIndex(r => r[6] === url || r[9] === url);
            if (rowIdx <= 0) return false;

            const sheetId = getSheetId()!;
            const colLetter = String.fromCharCode(65 + colIndex);
            const range = `${TAB_JOBS}!${colLetter}${rowIdx + 1}`;

            const putUrl = `${BASE(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
            const putRes = await fetch(putUrl, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ values: [[value]] }),
            });
            if (!putRes.ok) {
                const t = await putRes.text();
                throw new Error(`Sheets update ${putRes.status}: ${t.slice(0, 100)}`);
            }
            return true;
        });
    } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
    }
}
