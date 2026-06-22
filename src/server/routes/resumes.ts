import fs from 'fs';
import path from 'path';
import { Hono } from 'hono';
import { TINYCLAW_HOME } from '../../lib/config';
import { log } from '../../lib/logging';

const RESUMES_FILE = path.join(TINYCLAW_HOME, 'resumes.json');

export interface Resume {
    id: string;
    name: string;
    fileName: string;
    uploadedAt: number;
    updatedAt: number;
    tags: string[];
    isDefault: boolean;
    extractedText: string;
    wordCount: number;
}

function readResumes(): Resume[] {
    try {
        if (!fs.existsSync(RESUMES_FILE)) return [];
        return JSON.parse(fs.readFileSync(RESUMES_FILE, 'utf8'));
    } catch { return []; }
}

function writeResumes(resumes: Resume[]): void {
    fs.writeFileSync(RESUMES_FILE, JSON.stringify(resumes, null, 2) + '\n');
}

function cleanText(raw: string): string {
    return raw
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\n{4,}/g, '\n\n\n')
        .replace(/[ \t]{3,}/g, '  ')
        .trim();
}

const app = new Hono();

// GET /api/resumes — list all (includes extractedText for match scoring)
app.get('/api/resumes', (c) => {
    return c.json(readResumes());
});

// GET /api/resumes/:id — single resume with full text
app.get('/api/resumes/:id', (c) => {
    const id = c.req.param('id');
    const resumes = readResumes();
    const resume = resumes.find(r => r.id === id);
    if (!resume) return c.json({ error: 'not found' }, 404);
    return c.json(resume);
});

// POST /api/resumes — upload + parse
app.post('/api/resumes', async (c) => {
    let formData: FormData;
    try {
        formData = await c.req.formData();
    } catch {
        return c.json({ error: 'Expected multipart/form-data' }, 400);
    }

    const file = formData.get('file') as File | null;
    const nameParam = (formData.get('name') as string || '').trim();

    if (!file) return c.json({ error: 'file is required' }, 400);

    const fileName = file.name;
    const ext = path.extname(fileName).toLowerCase();

    if (!['.pdf', '.docx', '.txt'].includes(ext)) {
        return c.json({ error: 'Only PDF, DOCX, and TXT files are supported' }, 400);
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let extractedText = '';
    try {
        if (ext === '.pdf') {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { PDFParse } = require('pdf-parse');
            const parser = new PDFParse({ data: buffer });
            const result = await parser.getText();
            extractedText = result.text;
        } else if (ext === '.docx') {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const mammoth = require('mammoth');
            const result = await mammoth.extractRawText({ buffer });
            extractedText = result.value;
        } else {
            extractedText = buffer.toString('utf8');
        }
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return c.json({ error: `Failed to parse file: ${msg}` }, 500);
    }

    extractedText = cleanText(extractedText);
    const wordCount = extractedText.split(/\s+/).filter(Boolean).length;

    const resumes = readResumes();
    const resume: Resume = {
        id: `resume_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: nameParam || path.basename(fileName, ext),
        fileName,
        uploadedAt: Date.now(),
        updatedAt: Date.now(),
        tags: [],
        isDefault: resumes.length === 0,   // first upload becomes default
        extractedText,
        wordCount,
    };

    resumes.push(resume);
    writeResumes(resumes);
    log('INFO', `[API] Resume uploaded: ${resume.name} (${wordCount} words)`);
    return c.json({ ok: true, resume });
});

// PUT /api/resumes/:id — rename, tags, set default
app.put('/api/resumes/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json() as { name?: string; tags?: string[]; isDefault?: boolean };
    const resumes = readResumes();
    const idx = resumes.findIndex(r => r.id === id);
    if (idx === -1) return c.json({ error: 'not found' }, 404);

    if (body.name?.trim()) resumes[idx].name = body.name.trim();
    if (body.tags) resumes[idx].tags = body.tags;
    if (body.isDefault === true) {
        for (const r of resumes) r.isDefault = false;
        resumes[idx].isDefault = true;
    }
    resumes[idx].updatedAt = Date.now();
    writeResumes(resumes);
    log('INFO', `[API] Resume updated: ${resumes[idx].name}`);
    return c.json({ ok: true, resume: resumes[idx] });
});

// DELETE /api/resumes/:id
app.delete('/api/resumes/:id', (c) => {
    const id = c.req.param('id');
    const resumes = readResumes();
    const idx = resumes.findIndex(r => r.id === id);
    if (idx === -1) return c.json({ error: 'not found' }, 404);

    resumes.splice(idx, 1);
    // If the deleted one was default, promote the first remaining resume
    if (resumes.length > 0 && !resumes.some(r => r.isDefault)) {
        resumes[0].isDefault = true;
    }
    writeResumes(resumes);
    log('INFO', `[API] Resume deleted: ${id}`);
    return c.json({ ok: true });
});

export default app;
