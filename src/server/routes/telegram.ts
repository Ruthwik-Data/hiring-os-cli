/**
 * Telegram dashboard routes — message inbox, reply, and note saving.
 *
 * GET  /api/telegram/messages  — latest messages from the Inbox Sheets tab
 * POST /api/telegram/send      — enqueue a reply for the Telegram client to deliver
 * POST /api/telegram/note      — append a freeform note to the Inbox tab
 */

import { Hono } from 'hono';
import { getRows, appendRow, ensureHeader, ensureTabExists, TAB_INBOX, HEADERS } from '../../services/sheets-store';
import { enqueueResponse } from '../../lib/db';
import { log } from '../../lib/logging';
import { broadcastSSE } from '../sse';

const app = new Hono();

function parseLimit(q: string | undefined, def: number, max: number): number {
    const n = parseInt(q || '', 10);
    if (Number.isNaN(n) || n < 1) return def;
    return Math.min(n, max);
}

// Inbox row format written by telegram-client.ts:
// [timestamp, channel, senderId, senderName, text, telegramMessageId]
interface InboxMessage {
    timestamp: string;
    channel: string;
    chatId: string;
    username: string;
    text: string;
    telegramMessageId: string;
}

function rowToMessage(row: string[]): InboxMessage {
    return {
        timestamp: row[0] ?? '',
        channel: row[1] ?? '',
        chatId: row[2] ?? '',
        username: row[3] ?? '',
        text: row[4] ?? '',
        telegramMessageId: row[5] ?? '',
    };
}

// GET /api/telegram/messages?limit=50
app.get('/api/telegram/messages', async (c) => {
    try {
        const limit = parseLimit(c.req.query('limit'), 50, 200);
        // Ensure the Inbox tab exists before reading — creates it on first use
        await ensureTabExists(TAB_INBOX, HEADERS[TAB_INBOX]);
        const rows = await getRows(TAB_INBOX);
        // Skip header row, take most recent `limit` rows, newest first
        const data = rows.length <= 1 ? [] : rows.slice(1);
        const allMessages = data.slice(-limit).reverse();
        const messages = allMessages
            .filter(row => row[1] === 'telegram')
            .map(rowToMessage);
        log('DEBUG', `[Telegram API] /messages — total rows: ${data.length}, telegram rows: ${messages.length}`);
        return c.json({ ok: true, count: messages.length, messages });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log('ERROR', `[Telegram API] /messages failed: ${msg}`);
        return c.json({ ok: false, error: msg, messages: [] }, 500);
    }
});

// POST /api/telegram/send  { chatId: string, text: string }
app.post('/api/telegram/send', async (c) => {
    let body: { chatId?: string; text?: string } = {};
    try { body = await c.req.json(); } catch {
        return c.json({ ok: false, error: 'Invalid JSON' }, 400);
    }

    const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : '';
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!chatId || !text) {
        return c.json({ ok: false, error: 'chatId and text are required' }, 400);
    }

    const messageId = `tg_reply_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    enqueueResponse({
        channel: 'telegram',
        sender: 'dashboard',
        senderId: chatId,
        message: text,
        originalMessage: '',
        messageId,
        agent: 'dashboard',
    });

    return c.json({ ok: true, messageId });
});

// POST /api/telegram/note  { note: string }
app.post('/api/telegram/note', async (c) => {
    let body: { note?: string } = {};
    try { body = await c.req.json(); } catch {
        return c.json({ ok: false, error: 'Invalid JSON' }, 400);
    }

    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note) return c.json({ ok: false, error: 'note is required' }, 400);

    try {
        await ensureHeader(TAB_INBOX, HEADERS[TAB_INBOX]);
        await appendRow(TAB_INBOX, [
            new Date().toISOString(),
            'dashboard-note',
            '',
            'dashboard',
            note,
            '',
        ]);
        return c.json({ ok: true });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return c.json({ ok: false, error: msg }, 500);
    }
});

// POST /api/telegram/notify — called by telegram-client after a message is written to Sheets
// Broadcasts an SSE event so the dashboard auto-refreshes
app.post('/api/telegram/notify', (c) => {
    broadcastSSE('telegram_message', { timestamp: Date.now() });
    return c.json({ ok: true });
});

export default app;
