import fs from 'fs';
import path from 'path';
import { Hono } from 'hono';
import { Project, ProjectStatus, Priority } from '../../lib/types';
import { TINYCLAW_HOME } from '../../lib/config';
import { log } from '../../lib/logging';
import { broadcastSSE } from '../sse';

const PROJECTS_FILE = path.join(TINYCLAW_HOME, 'projects.json');
const TASKS_FILE    = path.join(TINYCLAW_HOME, 'tasks.json');

function readTasksRaw(): { id: string; projectId?: string; [k: string]: unknown }[] {
    try {
        if (!fs.existsSync(TASKS_FILE)) return [];
        return JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
    } catch { return []; }
}

function writeTasksRaw(tasks: { id: string; projectId?: string; [k: string]: unknown }[]): void {
    fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks, null, 2) + '\n');
}

function readProjects(): Project[] {
    try {
        if (!fs.existsSync(PROJECTS_FILE)) return [];
        return JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
    } catch {
        return [];
    }
}

function writeProjects(projects: Project[]): void {
    fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2) + '\n');
}

const VALID_STATUSES = new Set<ProjectStatus>(['planned', 'active', 'blocked', 'review', 'done']);
const VALID_PRIORITIES = new Set<Priority>(['low', 'medium', 'high', 'critical']);

const app = new Hono();

// GET /api/projects
app.get('/api/projects', (c) => {
    return c.json(readProjects());
});

// POST /api/projects
app.post('/api/projects', async (c) => {
    const body = await c.req.json() as Partial<Project>;
    if (!body.name?.trim()) {
        return c.json({ error: 'name is required' }, 400);
    }
    const status = (VALID_STATUSES.has(body.status as ProjectStatus) ? body.status : 'planned') as ProjectStatus;
    const priority = (VALID_PRIORITIES.has(body.priority as Priority) ? body.priority : 'medium') as Priority;
    const projects = readProjects();
    const project: Project = {
        id: `project_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: body.name.trim(),
        description: body.description?.trim() || '',
        status,
        owner: body.owner?.trim() || '',
        priority,
        dueDate: body.dueDate || undefined,
        createdAt: Date.now(),
        updatedAt: Date.now(),
    };
    projects.push(project);
    writeProjects(projects);
    log('INFO', `[API] Project created: ${project.name}`);
    broadcastSSE('project_updated', { action: 'created', projectId: project.id });
    return c.json({ ok: true, project });
});

// PUT /api/projects/:id
app.put('/api/projects/:id', async (c) => {
    const projectId = c.req.param('id');
    const body = await c.req.json() as Partial<Project>;
    const projects = readProjects();
    const idx = projects.findIndex(p => p.id === projectId);
    if (idx === -1) return c.json({ error: 'project not found' }, 404);
    projects[idx] = {
        ...projects[idx],
        ...body,
        id: projectId,
        updatedAt: Date.now(),
    };
    if (body.status && !VALID_STATUSES.has(body.status)) projects[idx].status = projects[idx - 1]?.status ?? 'planned';
    if (body.priority && !VALID_PRIORITIES.has(body.priority)) projects[idx].priority = 'medium';
    writeProjects(projects);
    log('INFO', `[API] Project updated: ${projectId}`);
    broadcastSSE('project_updated', { action: 'updated', projectId });
    return c.json({ ok: true, project: projects[idx] });
});

// GET /api/projects/:id/linked-tasks-count — how many tasks are linked (for confirmation warning)
app.get('/api/projects/:id/linked-tasks-count', (c) => {
    const projectId = c.req.param('id');
    const tasks = readTasksRaw();
    const count = tasks.filter(t => t.projectId === projectId).length;
    return c.json({ ok: true, count });
});

// DELETE /api/projects/:id — deletes project and unlinks any linked tasks
app.delete('/api/projects/:id', (c) => {
    const projectId = c.req.param('id');
    const projects = readProjects();
    const idx = projects.findIndex(p => p.id === projectId);
    if (idx === -1) return c.json({ error: 'project not found' }, 404);

    // Unlink tasks that reference this project
    const tasks = readTasksRaw();
    let unlinked = 0;
    for (const t of tasks) {
        if (t.projectId === projectId) {
            delete t.projectId;
            unlinked++;
        }
    }
    if (unlinked > 0) writeTasksRaw(tasks);

    projects.splice(idx, 1);
    writeProjects(projects);
    log('INFO', `[API] Project deleted: ${projectId} (${unlinked} tasks unlinked)`);
    broadcastSSE('project_updated', { action: 'deleted', projectId });
    return c.json({ ok: true, unlinked });
});

export default app;
