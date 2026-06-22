/**
 * Summaries route — rule-based daily and per-project summaries.
 * GET /api/summaries/daily
 * GET /api/summaries/project/:id
 */
import fs from 'fs';
import path from 'path';
import { Hono } from 'hono';
import { Task, Project } from '../../lib/types';
import { TINYCLAW_HOME } from '../../lib/config';
import { getRows, TAB_INBOX } from '../../services/sheets-store';

const TASKS_FILE = path.join(TINYCLAW_HOME, 'tasks.json');
const PROJECTS_FILE = path.join(TINYCLAW_HOME, 'projects.json');

function readTasks(): Task[] {
    try {
        if (!fs.existsSync(TASKS_FILE)) return [];
        return JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
    } catch { return []; }
}

function readProjects(): Project[] {
    try {
        if (!fs.existsSync(PROJECTS_FILE)) return [];
        return JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
    } catch { return []; }
}

const app = new Hono();

// GET /api/summaries/daily?days=1
app.get('/api/summaries/daily', async (c) => {
    const days = Math.min(parseInt(c.req.query('days') || '1', 10) || 1, 30);
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;

    const tasks = readTasks();
    const projects = readProjects();

    const tasksCreated = tasks.filter(t => t.createdAt >= cutoff);
    const tasksCompleted = tasks.filter(t => t.status === 'done' && t.updatedAt >= cutoff);
    const tasksInProgress = tasks.filter(t => t.status === 'in_progress');
    const activeProjects = projects.filter(p => p.status === 'active');
    const blockedProjects = projects.filter(p => p.status === 'blocked');
    const projectsUpdated = projects.filter(p => p.updatedAt >= cutoff);

    // Read recent Telegram messages from Sheets Inbox
    let telegramNotes: string[] = [];
    try {
        const rows = await getRows(TAB_INBOX);
        const data = rows.length > 1 ? rows.slice(1) : [];
        const cutoffIso = new Date(cutoff).toISOString();
        telegramNotes = data
            .filter(r => r[0] >= cutoffIso && r[1] === 'telegram' && r[4])
            .slice(-10)
            .map(r => `@${r[3] || 'unknown'}: ${r[4]}`);
    } catch { /* non-fatal */ }

    const summary = {
        date: new Date().toISOString().slice(0, 10),
        periodDays: days,
        tasks: {
            created: tasksCreated.length,
            completed: tasksCompleted.length,
            inProgress: tasksInProgress.length,
            recentlyCreated: tasksCreated.slice(-5).map(t => ({ id: t.id, title: t.title, status: t.status })),
            recentlyCompleted: tasksCompleted.slice(-5).map(t => ({ id: t.id, title: t.title })),
        },
        projects: {
            total: projects.length,
            active: activeProjects.length,
            blocked: blockedProjects.length,
            updatedRecently: projectsUpdated.length,
            blockedList: blockedProjects.map(p => ({ id: p.id, name: p.name })),
        },
        telegram: {
            recentMessages: telegramNotes.length,
            messages: telegramNotes,
        },
        generatedAt: new Date().toISOString(),
    };

    return c.json({ ok: true, summary });
});

// GET /api/summaries/project/:id
app.get('/api/summaries/project/:id', (c) => {
    const projectId = c.req.param('id');
    const projects = readProjects();
    const project = projects.find(p => p.id === projectId);
    if (!project) return c.json({ error: 'project not found' }, 404);

    const tasks = readTasks();
    const projectTasks = tasks.filter(t => t.projectId === projectId);

    const byStatus = {
        backlog: projectTasks.filter(t => t.status === 'backlog'),
        in_progress: projectTasks.filter(t => t.status === 'in_progress'),
        review: projectTasks.filter(t => t.status === 'review'),
        done: projectTasks.filter(t => t.status === 'done'),
    };

    const totalTasks = projectTasks.length;
    const completedTasks = byStatus.done.length;
    const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const recentActivity = projectTasks
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5)
        .map(t => ({ title: t.title, status: t.status, updatedAt: t.updatedAt }));

    const daysUntilDue = project.dueDate
        ? Math.ceil((new Date(project.dueDate).getTime() - Date.now()) / 86400000)
        : null;

    const blockers = byStatus.in_progress.filter(t =>
        Date.now() - t.updatedAt > 2 * 24 * 60 * 60 * 1000
    ).map(t => t.title);

    const summary = {
        project: {
            id: project.id,
            name: project.name,
            description: project.description,
            status: project.status,
            priority: project.priority,
            owner: project.owner,
            dueDate: project.dueDate,
            daysUntilDue,
        },
        progress,
        tasks: {
            total: totalTasks,
            completed: completedTasks,
            inProgress: byStatus.in_progress.length,
            inReview: byStatus.review.length,
            backlog: byStatus.backlog.length,
        },
        blockers,
        nextSteps: byStatus.backlog.slice(0, 3).map(t => t.title),
        recentActivity,
        generatedAt: new Date().toISOString(),
    };

    return c.json({ ok: true, summary });
});

export default app;
