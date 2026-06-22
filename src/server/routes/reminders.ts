import fs from 'fs';
import path from 'path';
import { Hono } from 'hono';
import { Reminder, ReminderStatus, ReminderType } from '../../lib/types';
import { TINYCLAW_HOME } from '../../lib/config';
import { log } from '../../lib/logging';

const REMINDERS_FILE = path.join(TINYCLAW_HOME, 'reminders.json');

function readReminders(): Reminder[] {
    try {
        if (!fs.existsSync(REMINDERS_FILE)) return [];
        return JSON.parse(fs.readFileSync(REMINDERS_FILE, 'utf8'));
    } catch {
        return [];
    }
}

function writeReminders(reminders: Reminder[]): void {
    fs.writeFileSync(REMINDERS_FILE, JSON.stringify(reminders, null, 2) + '\n');
}

const app = new Hono();

// GET /api/reminders?status=pending&agent=xxx&type=follow_up&today=true
app.get('/api/reminders', (c) => {
    let reminders = readReminders();

    const status = c.req.query('status');
    const agent = c.req.query('agent');
    const type = c.req.query('type');
    const todayOnly = c.req.query('today') === 'true';

    if (status) reminders = reminders.filter(r => r.status === status);
    if (agent) reminders = reminders.filter(r => r.assignedAgent === agent);
    if (type) reminders = reminders.filter(r => r.type === type);
    if (todayOnly) {
        const today = new Date().toISOString().slice(0, 10);
        reminders = reminders.filter(r => r.dueDate && r.dueDate <= today && r.status === 'pending');
    }

    // Sort: critical first, then high, then by dueDate ascending
    const priorityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    reminders.sort((a, b) => {
        const pa = priorityOrder[a.priority || 'medium'] ?? 2;
        const pb = priorityOrder[b.priority || 'medium'] ?? 2;
        if (pa !== pb) return pa - pb;
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return b.createdAt - a.createdAt;
    });

    return c.json(reminders);
});

// POST /api/reminders
app.post('/api/reminders', async (c) => {
    const body = await c.req.json() as Partial<Reminder>;
    if (!body.title) {
        return c.json({ error: 'title is required' }, 400);
    }
    const reminders = readReminders();
    const reminder: Reminder = {
        id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: (body.type as ReminderType) || 'reminder',
        title: body.title,
        description: body.description || undefined,
        dueDate: body.dueDate || undefined,
        priority: body.priority || 'medium',
        status: 'pending',
        assignedAgent: body.assignedAgent || undefined,
        createdAt: Date.now(),
        updatedAt: Date.now(),
    };
    reminders.push(reminder);
    writeReminders(reminders);
    log('INFO', `[API] Reminder created: ${reminder.title}`);
    return c.json({ ok: true, reminder });
});

// PUT /api/reminders/:id
app.put('/api/reminders/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json() as Partial<Reminder>;
    const reminders = readReminders();
    const idx = reminders.findIndex(r => r.id === id);
    if (idx === -1) return c.json({ error: 'reminder not found' }, 404);
    reminders[idx] = { ...reminders[idx], ...body, id, updatedAt: Date.now() };
    writeReminders(reminders);
    log('INFO', `[API] Reminder updated: ${id}`);
    return c.json({ ok: true, reminder: reminders[idx] });
});

// DELETE /api/reminders/:id
app.delete('/api/reminders/:id', (c) => {
    const id = c.req.param('id');
    const reminders = readReminders();
    const idx = reminders.findIndex(r => r.id === id);
    if (idx === -1) return c.json({ error: 'reminder not found' }, 404);
    reminders.splice(idx, 1);
    writeReminders(reminders);
    log('INFO', `[API] Reminder deleted: ${id}`);
    return c.json({ ok: true });
});

export default app;
