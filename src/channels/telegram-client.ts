#!/usr/bin/env node
/**
 * Telegram Client for TinyClaw Simple
 * Writes DM messages to queue and reads responses
 * Does NOT call Claude directly - that's handled by queue-processor
 *
 * Setup: Create a bot via @BotFather on Telegram to get a bot token.
 */

import TelegramBot from 'node-telegram-bot-api';
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';
import { ensureSenderPaired } from '../lib/pairing';
import { type JobResult } from '../services/job-search.js';
import { emitJobSearchEvent } from '../integrations/n8n';
import { appendRow, ensureHeader, updateJobFieldByUrl, TAB_INBOX, TAB_LINKS, HEADERS } from '../services/sheets-store.js';

import { config } from '../config/env.js';

const API_PORT = config.port;
const API_BASE = config.pmEngineApiUrl;

const SCRIPT_DIR = path.resolve(__dirname, '..', '..');
const _localTinyclaw = path.join(SCRIPT_DIR, '.tinyclaw');
const TINYCLAW_HOME = process.env.TINYCLAW_HOME
    || (fs.existsSync(path.join(_localTinyclaw, 'settings.json'))
        ? _localTinyclaw
        : path.join(require('os').homedir(), '.tinyclaw'));
const LOG_FILE = path.join(TINYCLAW_HOME, 'logs/telegram.log');
const SETTINGS_FILE = path.join(TINYCLAW_HOME, 'settings.json');
const FILES_DIR = path.join(TINYCLAW_HOME, 'files');
const PAIRING_FILE = path.join(TINYCLAW_HOME, 'pairing.json');

// Ensure directories exist
[path.dirname(LOG_FILE), FILES_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
});

// Validate bot token
const TELEGRAM_BOT_TOKEN = config.telegramBotToken;
if (!TELEGRAM_BOT_TOKEN || TELEGRAM_BOT_TOKEN === 'your_token_here') {
    console.error('ERROR: TELEGRAM_BOT_TOKEN is not set in .env file');
    process.exit(1);
}

interface PendingMessage {
    chatId: number;
    messageId: number;
    timestamp: number;
}

const LAST_JOB_RESULTS = new Map<string, JobResult[]>();

function parseMessage(text: string): { command: string; argsString: string; args: string[] } {
    const raw = (text || '').trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    const command = (parts[0] || '').toLowerCase().replace(/^\//, '');
    const args = parts.slice(1);
    const argsString = args.join(' ');
    return { command, argsString, args };
}

function formatJobList(jobs: JobResult[], maxItems?: number): string {
    const list = maxItems ? jobs.slice(0, maxItems) : jobs;
    return list
        .map((j, i) => `${i + 1}) ${j.title} — ${j.company} (${j.location ?? '—'}) [${j.source}]\n   ${j.url}`)
        .join('\n\n');
}

function getWelcomeText(): string {
    return [
        '👋 Welcome to TinyClaw Mission Control',
        '',
        'I help you manage PM job search and daily tasks.',
        '',
        '── Quick start ──',
        '@pa what should I do today',
        '@pa remind me to follow up with recruiter',
        '@job refresh jobs',
        'jobs → search PM jobs now',
        'today → see all reminders + overdue items',
        '',
        'Type /help for full command list',
        'Type /agents to see your configured agents',
    ].join('\n');
}

function getHelpText(): string {
    return [
        '📋 TinyClaw Bot — Commands',
        '',
        '── Agent Routing ──',
        '@pa <message>         Personal Assistant',
        '@assistant <message>  Same as @pa',
        '@job <message>        Job Agent',
        '@jobs <message>       Same as @job',
        '@<agent_id> <msg>     Route to any named agent',
        '',
        '── Job Commands ──',
        'jobs                  Search PM jobs (updates Sheets)',
        'jobs last             Show last search results again',
        'jobs debug            Show provider counts + errors',
        'open <n>              Get URL for job #n from results',
        'save link <url>       Save link to Sheets Links tab',
        'save <n>              Mark job #n as saved in Sheets',
        'status <n> <state>    Update job status (applied/interview/rejected)',
        'note <n> <text>       Add note to job #n in Sheets',
        'roles                 Show target PM roles list',
        '',
        '── Assistant Commands ──',
        'today                 Show today\'s reminders + follow-ups',
        '@pa today             Same via agent routing',
        '@pa <reminder>        Send task/reminder to your assistant',
        '@pa what is overdue   Ask what needs attention',
        '',
        '── Info ──',
        'ping                  Health check',
        'whoami                Show your sender ID',
        'agents                List configured agents + prefixes',
        'help                  Show this message',
        '',
        '── Examples ──',
        '  jobs',
        '  @pa remind me to follow up with Stripe recruiter tomorrow',
        '  @pa what should I do today',
        '  @pa what is overdue',
        '  @job show visa-friendly roles',
        '  open 3',
        '  save link https://example.com nice role',
        '  status 2 applied',
        '  today',
    ].join('\n');
}

type CommandContext = {
    chatId: number;
    messageId: number;
    sender: string;
    senderId: string;
    args: string[];
    argsString: string;
};

async function runCommandRouter(
    ctx: CommandContext,
    command: string,
    bot: TelegramBot,
    sendMsg: (chatId: number, text: string, opts?: TelegramBot.SendMessageOptions) => Promise<void>,
): Promise<boolean> {
    const handlers: Record<string, (c: CommandContext) => Promise<void>> = {
        start: async (c) => {
            log('INFO', '/start command received');
            await sendMsg(c.chatId, getWelcomeText(), { reply_to_message_id: c.messageId });
        },
        help: async (c) => {
            log('INFO', 'Help command received');
            await sendMsg(c.chatId, getHelpText(), { reply_to_message_id: c.messageId });
        },
        ping: async (c) => {
            log('DEBUG', `[HANDLER] ping triggered for chatId=${c.chatId}`);
            await sendMsg(c.chatId, 'pong', { reply_to_message_id: c.messageId });
            log('DEBUG', `[HANDLER] ping reply sent`);
        },
        roles: async (c) => {
            const roles = [
                'Product Manager',
                'Senior Product Manager',
                'AI Product Manager',
                'Technical Product Manager',
                'Growth Product Manager',
                'Associate Product Manager',
                'Group Product Manager',
                'Product Strategy',
                'Platform Product Manager',
                'Data Product Manager'
            ];
            await sendMsg(c.chatId, `Target Roles:\n- ${roles.join('\n- ')}`, { reply_to_message_id: c.messageId });
        },
        jobs: async (c) => {
            if (c.args[0] === 'last') {
                const last = LAST_JOB_RESULTS.get(c.senderId);
                if (!last || last.length === 0) {
                    await sendMsg(c.chatId, 'No previous job results. Use "jobs" first.', { reply_to_message_id: c.messageId });
                    return;
                }
                await sendMsg(c.chatId, formatJobList(last, 7), { reply_to_message_id: c.messageId });
                return;
            }
            if (c.args[0] === 'debug') {
                await bot.sendMessage(c.chatId, '🔎 Searching jobs (debug)…');
                const modifiers = c.args.slice(1).join(' ').trim();
                try {
                    const res = await fetch(`${API_BASE}/api/jobs/run`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ modifiers, requestedBy: c.sender }),
                    });
                    if (!res.ok) throw new Error(await res.text());
                    const data = await res.json() as any;
                    const d = data.debug;
                    let reply = `Serper: ${d.serperCount}, deduped: ${d.dedupedCount}, returned: ${d.returnedCount}\nAppended to Sheets: ${data.appended}`;
                    if (d.serperError) reply += `\nSerper error: ${d.serperError}`;
                    if (data.appendError) reply += `\nSheets error: ${data.appendError}`;
                    await sendMsg(c.chatId, reply, { reply_to_message_id: c.messageId });
                } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    await sendMsg(c.chatId, `Job search failed: ${msg}`, { reply_to_message_id: c.messageId });
                }
                return;
            }
            log('INFO', `[JOBS] /jobs triggered by ${c.sender} (${c.senderId}) — calling ${API_BASE}/api/jobs/run`);
            await bot.sendMessage(c.chatId, '🔎 Searching jobs…');
            const modifiers = c.argsString.trim();
            try {
                const res = await fetch(`${API_BASE}/api/jobs/run`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ modifiers, requestedBy: c.sender }),
                });
                if (!res.ok) throw new Error(await res.text());
                const data = await res.json() as any;
                const results = data.results || [];
                const debug = data.debug || {};

                emitJobSearchEvent({ senderId: c.senderId, query: modifiers || 'PM jobs', jobCount: results.length, timestamp: Date.now() });
                LAST_JOB_RESULTS.set(c.senderId, results);

                log('INFO', `[JOBS] PM Jobs refreshed: ${results.length} jobs found, ${data.appended ?? 0} appended to Sheets`);
                const toShow = results.slice(0, 10);
                let reply = toShow.length > 0
                    ? `PM Jobs refreshed: ${results.length} jobs found\n\n${formatJobList(toShow)}`
                    : 'PM Jobs refresh complete — no new jobs found.';

                if (debug.serperError) {
                    reply += '\n\n⚠️ ' + debug.serperError;
                }

                await sendMsg(c.chatId, reply, { reply_to_message_id: c.messageId });
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                await sendMsg(c.chatId, `Job search API failed: ${msg}.`, { reply_to_message_id: c.messageId });
            }
        },
        open: async (c) => {
            const n = parseInt(c.args[0] || '0', 10);
            const last = LAST_JOB_RESULTS.get(c.senderId);
            if (!last || n < 1 || n > last.length) {
                await sendMsg(c.chatId, `Invalid job number. Use "jobs" or "jobs last" first, then open <1-${last?.length ?? 0}>.`, { reply_to_message_id: c.messageId });
                return;
            }
            await sendMsg(c.chatId, last[n - 1].url, { reply_to_message_id: c.messageId });
        },
        save: async (c) => {
            if (c.args[0] === 'link') {
                const url = (c.args[1] || '').trim();
                const notes = c.args.slice(2).join(' ').trim();
                if (!url) {
                    await sendMsg(c.chatId, 'Usage: save link <url> [optional notes]', { reply_to_message_id: c.messageId });
                    return;
                }
                try {
                    await ensureHeader(TAB_LINKS, HEADERS[TAB_LINKS] || []);
                    await appendRow(TAB_LINKS, [
                        new Date().toISOString(),
                        'telegram',
                        url,
                        '',
                        '',
                        notes,
                        'New',
                    ]);
                    await sendMsg(c.chatId, 'Saved link.', { reply_to_message_id: c.messageId });
                } catch (e) {
                    const msg = e instanceof Error ? e.message : String(e);
                    await sendMsg(c.chatId, `Failed to save link: ${msg}`, { reply_to_message_id: c.messageId });
                }
                return;
            }
            const n = parseInt(c.args[0] || '0', 10);
            const last = LAST_JOB_RESULTS.get(c.senderId);
            if (!last || n < 1 || n > last.length) {
                await sendMsg(c.chatId, `Invalid job number. Use "jobs" or "jobs last" first.`, { reply_to_message_id: c.messageId });
                return;
            }
            try {
                const job = last[n - 1];
                const updated = await updateJobFieldByUrl(job.url, 7, 'Saved');
                await sendMsg(c.chatId, updated ? `Saved job #${n}` : `Could not find job #${n} in sheets.`, { reply_to_message_id: c.messageId });
            } catch (e) {
                await sendMsg(c.chatId, `Failed to save job: ${(e as Error).message}`, { reply_to_message_id: c.messageId });
            }
        },
        status: async (c) => {
            const n = parseInt(c.args[0] || '0', 10);
            const state = c.args.slice(1).join(' ');
            const last = LAST_JOB_RESULTS.get(c.senderId);
            if (!last || n < 1 || n > last.length || !state) {
                await sendMsg(c.chatId, `Usage: /status <n> <applied|interview|rejected>`, { reply_to_message_id: c.messageId });
                return;
            }
            try {
                const job = last[n - 1];
                const updated = await updateJobFieldByUrl(job.url, 7, state);
                await sendMsg(c.chatId, updated ? `Status for job #${n} set to "${state}".` : `Could not find job #${n} in sheets.`, { reply_to_message_id: c.messageId });
            } catch (e) {
                await sendMsg(c.chatId, `Failed to update status: ${(e as Error).message}`, { reply_to_message_id: c.messageId });
            }
        },
        note: async (c) => {
            const n = parseInt(c.args[0] || '0', 10);
            const text = c.args.slice(1).join(' ');
            const last = LAST_JOB_RESULTS.get(c.senderId);
            if (!last || n < 1 || n > last.length || !text) {
                await sendMsg(c.chatId, `Usage: /note <n> <text>`, { reply_to_message_id: c.messageId });
                return;
            }
            try {
                const job = last[n - 1];
                const updated = await updateJobFieldByUrl(job.url, 8, text);
                await sendMsg(c.chatId, updated ? `Note for job #${n} saved: ${text}` : `Could not find job #${n} in sheets.`, { reply_to_message_id: c.messageId });
            } catch (e) {
                await sendMsg(c.chatId, `Failed to save note: ${(e as Error).message}`, { reply_to_message_id: c.messageId });
            }
        },
        ask: async (c) => {
            const question = c.argsString || '(no question)';
            await sendMsg(c.chatId, `Question received: ${question} (stub)`, { reply_to_message_id: c.messageId });
        },
        whoami: async (c) => {
            await sendMsg(c.chatId, `${c.sender} (${c.senderId})`, { reply_to_message_id: c.messageId });
        },
        agent: async (c) => {
            log('INFO', 'Agent list command received');
            await sendMsg(c.chatId, getAgentListText(), { reply_to_message_id: c.messageId });
        },
        // Alias: "agents" → same as "agent"
        agents: async (c) => {
            log('INFO', 'Agents list command received');
            await sendMsg(c.chatId, getAgentListText(), { reply_to_message_id: c.messageId });
        },
        // Today: fetch pending reminders due today or overdue
        today: async (c) => {
            log('INFO', 'Today command received');
            try {
                const res = await fetch(`${API_BASE}/api/reminders?status=pending&today=true`);
                if (!res.ok) {
                    await sendMsg(c.chatId, 'Could not fetch today\'s items. Is the API running?', { reply_to_message_id: c.messageId });
                    return;
                }
                const reminders = await res.json() as Array<{
                    type: string; title: string; description?: string; dueDate?: string; priority?: string;
                }>;
                if (reminders.length === 0) {
                    await sendMsg(c.chatId, '✅ All clear for today. No pending reminders or follow-ups.', { reply_to_message_id: c.messageId });
                    return;
                }
                const today = new Date().toISOString().slice(0, 10);
                const lines: string[] = [`📋 Today — ${reminders.length} item${reminders.length !== 1 ? 's' : ''} need attention\n`];
                for (const r of reminders) {
                    const icon = r.type === 'follow_up' ? '🔁' : r.type === 'daily_task' ? '☑️' : r.type === 'note' ? '📝' : '🔔';
                    const overdue = r.dueDate && r.dueDate < today ? ' ⚠️ OVERDUE' : '';
                    const prio = r.priority && r.priority !== 'medium' ? ` [${r.priority}]` : '';
                    lines.push(`${icon} ${r.title}${overdue}${prio}`);
                    if (r.description) lines.push(`   ${r.description}`);
                }
                lines.push('\nOpen dashboard /today for full view + to add items');
                await sendMsg(c.chatId, lines.join('\n'), { reply_to_message_id: c.messageId });
            } catch (e) {
                await sendMsg(c.chatId, `Error fetching today\'s items: ${(e as Error).message}`, { reply_to_message_id: c.messageId });
            }
        },
        team: async (c) => {
            log('INFO', 'Team list command received');
            await sendMsg(c.chatId, getTeamListText(), { reply_to_message_id: c.messageId });
        },
        reset: async (c) => {
            if (c.args.length === 0) {
                await sendMsg(c.chatId, 'Usage: /reset @agent_id [@agent_id2 ...]\nSpecify which agent(s) to reset.', { reply_to_message_id: c.messageId });
                return;
            }
            log('INFO', 'Per-agent reset command received');
            const agentArgs = c.args.map(a => a.replace(/^@/, '').toLowerCase());
            try {
                const settingsData = fs.readFileSync(SETTINGS_FILE, 'utf8');
                const settings = JSON.parse(settingsData);
                const agents = settings.agents || {};
                const workspacePath = settings?.workspace?.path || path.join(require('os').homedir(), 'tinyclaw-workspace');
                const resetResults: string[] = [];
                for (const agentId of agentArgs) {
                    if (!agents[agentId]) {
                        resetResults.push(`Agent '${agentId}' not found.`);
                        continue;
                    }
                    const flagDir = path.join(workspacePath, agentId);
                    if (!fs.existsSync(flagDir)) fs.mkdirSync(flagDir, { recursive: true });
                    fs.writeFileSync(path.join(flagDir, 'reset_flag'), 'reset');
                    resetResults.push(`Reset @${agentId} (${agents[agentId].name}).`);
                }
                await sendMsg(c.chatId, resetResults.join('\n'), { reply_to_message_id: c.messageId });
            } catch {
                await sendMsg(c.chatId, 'Could not process reset command. Check settings.', { reply_to_message_id: c.messageId });
            }
        },
    };

    const handler = handlers[command];
    if (handler) {
        await handler(ctx);
        return true;
    }
    return false;
}

function sanitizeFileName(fileName: string): string {
    const baseName = path.basename(fileName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    return baseName.length > 0 ? baseName : 'file.bin';
}

function ensureFileExtension(fileName: string, fallbackExt: string): string {
    if (path.extname(fileName)) {
        return fileName;
    }
    return `${fileName}${fallbackExt}`;
}

function buildUniqueFilePath(dir: string, preferredName: string): string {
    const cleanName = sanitizeFileName(preferredName);
    const ext = path.extname(cleanName);
    const stem = path.basename(cleanName, ext);
    let candidate = path.join(dir, cleanName);
    let counter = 1;
    while (fs.existsSync(candidate)) {
        candidate = path.join(dir, `${stem}_${counter}${ext}`);
        counter++;
    }
    return candidate;
}

// Track pending messages (waiting for response)
const pendingMessages = new Map<string, PendingMessage>();
let processingOutgoingQueue = false;

// Logger
function log(level: string, message: string): void {
    const timestamp = new Date().toISOString();
    const logMessage = `[${timestamp}] [${level}] ${message}\n`;
    console.log(logMessage.trim());
    fs.appendFileSync(LOG_FILE, logMessage);
}

// Load teams from settings for /team command
function getTeamListText(): string {
    try {
        const settingsData = fs.readFileSync(SETTINGS_FILE, 'utf8');
        const settings = JSON.parse(settingsData);
        const teams = settings.teams;
        if (!teams || Object.keys(teams).length === 0) {
            return 'No teams configured.\n\nCreate a team with: tinyclaw team add';
        }
        let text = 'Available Teams:\n';
        for (const [id, team] of Object.entries(teams) as [string, any][]) {
            text += `\n@${id} - ${team.name}`;
            text += `\n  Agents: ${team.agents.join(', ')}`;
            text += `\n  Leader: @${team.leader_agent}`;
        }
        text += '\n\nUsage: Start your message with @team_id to route to a team.';
        return text;
    } catch {
        return 'Could not load team configuration.';
    }
}

// Resolve a @mention to { agentId, agentName } by role alias or direct agent/team ID
function resolveAgentMention(mention: string): { agentId: string; agentName: string; isTeam?: boolean } | null {
    try {
        const settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
        const agents: Record<string, any> = settings.agents || {};
        const teams: Record<string, any> = settings.teams || {};

        const PA_ALIASES = ['pa', 'assistant', 'personal', 'personalassistant'];
        const JOB_ALIASES = ['job', 'jobs', 'jobagent'];

        if (PA_ALIASES.includes(mention)) {
            for (const [id, agent] of Object.entries(agents)) {
                if (agent.role === 'personal_assistant') return { agentId: id, agentName: agent.name };
            }
            // Fallback: return first agent if none has PA role
            const first = Object.entries(agents)[0];
            if (first) return { agentId: first[0], agentName: (first[1] as any).name };
        }

        if (JOB_ALIASES.includes(mention)) {
            for (const [id, agent] of Object.entries(agents)) {
                if (agent.role === 'job_agent') return { agentId: id, agentName: agent.name };
            }
            // Fallback: return first agent if none has job_agent role
            const first = Object.entries(agents)[0];
            if (first) return { agentId: first[0], agentName: (first[1] as any).name };
        }

        // Direct agent ID match
        if (agents[mention]) return { agentId: mention, agentName: agents[mention].name };

        // Direct team ID match
        if (teams[mention]) return { agentId: mention, agentName: teams[mention].name, isTeam: true };

        return null;
    } catch {
        return null;
    }
}

// Load agents from settings for /agent command
function getAgentListText(): string {
    try {
        const settingsData = fs.readFileSync(SETTINGS_FILE, 'utf8');
        const settings = JSON.parse(settingsData);
        const agents: Record<string, any> = settings.agents || {};
        const teams: Record<string, any> = settings.teams || {};

        if (Object.keys(agents).length === 0 && Object.keys(teams).length === 0) {
            return [
                'No agents configured yet.',
                '',
                'Create agents in the TinyClaw dashboard → /agents',
                'Then set their role (Job Agent or Personal Assistant)',
                'and use @pa or @job to route messages here.',
            ].join('\n');
        }

        const lines: string[] = ['🤖 Configured Agents\n'];

        for (const [id, agent] of Object.entries(agents)) {
            const role: string = agent.role || 'general';
            let telegramPrefix = `@${id}`;
            let roleLabel = 'General';
            let handles = agent.specialty || `${agent.provider}/${agent.model}`;

            if (role === 'personal_assistant') {
                telegramPrefix = `@pa  or  @assistant  or  @${id}`;
                roleLabel = 'Personal Assistant';
                handles = agent.specialty || 'reminders, follow-ups, today view, daily tasks';
            } else if (role === 'job_agent') {
                telegramPrefix = `@job  or  @jobs  or  @${id}`;
                roleLabel = 'Job Agent';
                handles = agent.specialty || 'PM job search, visa filter, job summaries';
            }

            lines.push(`── ${agent.name} ──`);
            lines.push(`Role:     ${roleLabel}`);
            lines.push(`Telegram: ${telegramPrefix}`);
            lines.push(`Handles:  ${handles}`);
            if (agent.description) lines.push(`Info:     ${agent.description}`);
            lines.push('');
        }

        if (Object.keys(teams).length > 0) {
            lines.push('── Teams ──');
            for (const [id, team] of Object.entries(teams)) {
                lines.push(`@${id} — ${team.name} (${team.agents?.length || 0} agents)`);
            }
            lines.push('');
        }

        lines.push('Usage: Start with @pa, @job, or @<agent_id> to route your message.');
        return lines.join('\n');
    } catch {
        return 'Could not load agent configuration.';
    }
}

// Split long messages for Telegram's 4096 char limit
function splitMessage(text: string, maxLength = 4096): string[] {
    if (text.length <= maxLength) {
        return [text];
    }

    const chunks: string[] = [];
    let remaining = text;

    while (remaining.length > 0) {
        if (remaining.length <= maxLength) {
            chunks.push(remaining);
            break;
        }

        // Try to split at a newline boundary
        let splitIndex = remaining.lastIndexOf('\n', maxLength);

        // Fall back to space boundary
        if (splitIndex <= 0) {
            splitIndex = remaining.lastIndexOf(' ', maxLength);
        }

        // Hard-cut if no good boundary found
        if (splitIndex <= 0) {
            splitIndex = maxLength;
        }

        chunks.push(remaining.substring(0, splitIndex));
        remaining = remaining.substring(splitIndex).replace(/^\n/, '');
    }

    return chunks;
}

async function sendTelegramMessage(
    chatId: number,
    text: string,
    options: TelegramBot.SendMessageOptions = {},
): Promise<void> {
    log('DEBUG', `[SEND] sendTelegramMessage called — chatId=${chatId} text=${JSON.stringify(text.substring(0, 60))}...`);
    try {
        await bot.sendMessage(chatId, text, {
            ...options,
            parse_mode: 'Markdown',
        });
        log('DEBUG', `[SEND] bot.sendMessage succeeded for chatId=${chatId}`);
    } catch (error) {
        const message = (error as Error).message || '';
        log('DEBUG', `[SEND] bot.sendMessage error: ${message}`);
        if (!message.toLowerCase().includes("can't parse entities")) {
            throw error;
        }

        log('WARN', 'Failed to parse Telegram Markdown, retrying without Markdown parsing');
        await bot.sendMessage(chatId, text, options);
        log('DEBUG', `[SEND] bot.sendMessage retry (no Markdown) succeeded for chatId=${chatId}`);
    }
}

// Download a file from URL to local path
function downloadFile(url: string, destPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const file = fs.createWriteStream(destPath);
        const request = (url.startsWith('https') ? https.get(url, handleResponse) : http.get(url, handleResponse));

        function handleResponse(response: http.IncomingMessage): void {
            if (response.statusCode === 301 || response.statusCode === 302) {
                const redirectUrl = response.headers.location;
                if (redirectUrl) {
                    file.close();
                    fs.unlinkSync(destPath);
                    downloadFile(redirectUrl, destPath).then(resolve).catch(reject);
                    return;
                }
            }
            response.pipe(file);
            file.on('finish', () => { file.close(); resolve(); });
        }

        request.on('error', (err) => {
            fs.unlink(destPath, () => { }); // Clean up on error
            reject(err);
        });
    });
}

// Download a Telegram file by file_id and return the local path
async function downloadTelegramFile(fileId: string, ext: string, messageId: string, originalName?: string): Promise<string | null> {
    try {
        const file = await bot.getFile(fileId);
        if (!file.file_path) return null;

        const url = `https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}/${file.file_path}`;
        const telegramPathName = path.basename(file.file_path);
        const sourceName = originalName || telegramPathName || `file_${Date.now()}${ext}`;
        const withExt = ensureFileExtension(sourceName, ext || '.bin');
        const filename = `telegram_${messageId}_${withExt}`;
        const localPath = buildUniqueFilePath(FILES_DIR, filename);

        await downloadFile(url, localPath);
        log('INFO', `Downloaded file: ${path.basename(localPath)}`);
        return localPath;
    } catch (error) {
        log('ERROR', `Failed to download file: ${(error as Error).message}`);
        return null;
    }
}

// Get file extension from mime type
function extFromMime(mime?: string): string {
    if (!mime) return '';
    const map: Record<string, string> = {
        'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif',
        'image/webp': '.webp', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3',
        'video/mp4': '.mp4', 'application/pdf': '.pdf',
    };
    return map[mime] || '';
}

function pairingMessage(code: string): string {
    return [
        'This sender is not paired yet.',
        `Your pairing code: ${code}`,
        'Ask the TinyClaw owner to approve you with:',
        `tinyclaw pairing approve ${code}`,
    ].join('\n');
}

// Initialize Telegram bot (polling mode)
log('DEBUG', `[STARTUP] TINYCLAW_HOME resolved to: ${TINYCLAW_HOME}`);
log('DEBUG', `[STARTUP] PAIRING_FILE: ${PAIRING_FILE}`);
log('DEBUG', `[STARTUP] API_BASE: ${API_BASE}`);
const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });
log('DEBUG', '[STARTUP] TelegramBot instance created with polling: true');

// Bot ready
bot.getMe().then(async (me: TelegramBot.User) => {
    log('INFO', `Telegram bot connected as @${me.username}`);
    log('DEBUG', `[STARTUP] Bot polling started — waiting for messages on @${me.username}`);

    // Register bot commands so they appear in Telegram's "/" menu
    await bot.setMyCommands([
        { command: 'start', description: 'Welcome + quick start guide' },
        { command: 'help', description: 'Full command reference' },
        { command: 'agents', description: 'List agents and their @prefixes' },
        { command: 'today', description: 'Show today\'s reminders and overdue items' },
        { command: 'jobs', description: 'Search PM jobs (updates Sheets)' },
        { command: 'ping', description: 'Health check' },
        { command: 'whoami', description: 'Show your sender ID' },
        { command: 'team', description: 'List available teams' },
        { command: 'reset', description: 'Reset agent conversation history' },
    ]).catch((err: Error) => log('WARN', `Failed to register commands: ${err.message}`));

    log('INFO', 'Listening for messages...');
}).catch((err: Error) => {
    log('ERROR', `Failed to connect: ${err.message}`);
    process.exit(1);
});

// Message received - Write to queue
bot.on('message', async (msg: TelegramBot.Message) => {
    try {
        log('DEBUG', `[MSG] Received update — chat.id=${msg.chat.id} chat.type=${msg.chat.type} text=${JSON.stringify(msg.text || msg.caption || '(no text)')}`);

        // Skip group/channel messages - only handle private chats
        if (msg.chat.type !== 'private') {
            log('DEBUG', `[MSG] Skipping non-private chat type: ${msg.chat.type}`);
            return;
        }

        // Determine message text and any media files
        let messageText = msg.text || msg.caption || '';
        const downloadedFiles: string[] = [];
        const queueMessageId = `${Date.now()}_${Math.random().toString(36).substring(7)}`;

        // Handle photo messages
        if (msg.photo && msg.photo.length > 0) {
            // Get the largest photo (last in array)
            const photo = msg.photo[msg.photo.length - 1];
            const filePath = await downloadTelegramFile(photo.file_id, '.jpg', queueMessageId, `photo_${msg.message_id}.jpg`);
            if (filePath) downloadedFiles.push(filePath);
        }

        // Handle document/file messages
        if (msg.document) {
            const ext = msg.document.file_name
                ? path.extname(msg.document.file_name)
                : extFromMime(msg.document.mime_type);
            const filePath = await downloadTelegramFile(msg.document.file_id, ext, queueMessageId, msg.document.file_name);
            if (filePath) downloadedFiles.push(filePath);
        }

        // Handle audio messages
        if (msg.audio) {
            const ext = extFromMime(msg.audio.mime_type) || '.mp3';
            const audioFileName = ('file_name' in msg.audio) ? (msg.audio as { file_name?: string }).file_name : undefined;
            const filePath = await downloadTelegramFile(msg.audio.file_id, ext, queueMessageId, audioFileName);
            if (filePath) downloadedFiles.push(filePath);
        }

        // Handle voice messages
        if (msg.voice) {
            const filePath = await downloadTelegramFile(msg.voice.file_id, '.ogg', queueMessageId, `voice_${msg.message_id}.ogg`);
            if (filePath) downloadedFiles.push(filePath);
        }

        // Handle video messages
        if (msg.video) {
            const ext = extFromMime(msg.video.mime_type) || '.mp4';
            const videoFileName = ('file_name' in msg.video) ? (msg.video as { file_name?: string }).file_name : undefined;
            const filePath = await downloadTelegramFile(msg.video.file_id, ext, queueMessageId, videoFileName);
            if (filePath) downloadedFiles.push(filePath);
        }

        // Handle video notes (round video messages)
        if (msg.video_note) {
            const filePath = await downloadTelegramFile(msg.video_note.file_id, '.mp4', queueMessageId, `video_note_${msg.message_id}.mp4`);
            if (filePath) downloadedFiles.push(filePath);
        }

        // Handle sticker
        if (msg.sticker) {
            const ext = msg.sticker.is_animated ? '.tgs' : msg.sticker.is_video ? '.webm' : '.webp';
            const filePath = await downloadTelegramFile(msg.sticker.file_id, ext, queueMessageId, `sticker_${msg.message_id}${ext}`);
            if (filePath) downloadedFiles.push(filePath);
            if (!messageText) messageText = `[Sticker: ${msg.sticker.emoji || 'sticker'}]`;
        }

        // Skip if no text and no media
        if ((!messageText || messageText.trim().length === 0) && downloadedFiles.length === 0) {
            return;
        }

        const sender = msg.from
            ? (msg.from.first_name + (msg.from.last_name ? ` ${msg.from.last_name}` : ''))
            : 'Unknown';
        const senderId = msg.chat.id.toString();

        log('INFO', `Message from ${sender}: ${messageText.substring(0, 50)}${downloadedFiles.length > 0 ? ` [+${downloadedFiles.length} file(s)]` : ''}...`);

        log('DEBUG', `[PAIRING] Checking sender ${sender} (${senderId}) against ${PAIRING_FILE}`);
        const pairing = ensureSenderPaired(PAIRING_FILE, 'telegram', senderId, sender);
        log('DEBUG', `[PAIRING] Result: approved=${pairing.approved} code=${pairing.code || 'n/a'} isNewPending=${pairing.isNewPending ?? false}`);
        if (!pairing.approved && pairing.code) {
            if (pairing.isNewPending) {
                log('INFO', `Blocked unpaired Telegram sender ${sender} (${senderId}) with code ${pairing.code}`);
                await bot.sendMessage(msg.chat.id, pairingMessage(pairing.code), {
                    reply_to_message_id: msg.message_id,
                });
            } else {
                log('INFO', `Blocked pending Telegram sender ${sender} (${senderId}) without re-sending pairing message`);
            }
            return;
        }

        // Inbox mirror: append every approved message to Inbox tab
        log('INFO', `[INBOX] Writing to Sheets Inbox — sender=${sender} (${senderId}) text="${(messageText || '').substring(0, 60)}"`);
        try {
            await ensureHeader(TAB_INBOX, HEADERS[TAB_INBOX]);
            await appendRow(TAB_INBOX, [
                new Date().toISOString(),
                'telegram',
                senderId,
                sender,
                messageText || '',
                String(msg.message_id),
            ]);
            log('INFO', '[INBOX] Sheets row written ✓');
            // Notify API server → broadcast SSE so dashboard auto-refreshes
            fetch(`${API_BASE}/api/telegram/notify`, { method: 'POST' }).catch(() => {});
        } catch (e) {
            log('WARN', `[INBOX] Sheets append failed: ${e instanceof Error ? e.message : String(e)}`);
        }

        // Route text messages: @mention first, then command router
        if (messageText && messageText.trim().length > 0) {
            const trimmedText = messageText.trim();

            // ── @mention routing ────────────────────────────────────────────
            // If message starts with @, try to resolve to a configured agent or team.
            // This handles: @pa hi, @job refresh jobs, @myagent do something
            if (trimmedText.startsWith('@')) {
                const spaceIdx = trimmedText.indexOf(' ');
                const mentionRaw = spaceIdx > 0 ? trimmedText.slice(1, spaceIdx) : trimmedText.slice(1);
                const mention = mentionRaw.toLowerCase();
                const agentMessage = spaceIdx > 0 ? trimmedText.slice(spaceIdx + 1).trim() : '';

                const resolved = resolveAgentMention(mention);
                if (resolved) {
                    const { agentId, agentName } = resolved;

                    // Handle @pa today / @job today as a shortcut
                    if (agentMessage.toLowerCase() === 'today' || agentMessage.toLowerCase() === 'what should i do today') {
                        const ctx: CommandContext = {
                            chatId: msg.chat.id, messageId: msg.message_id,
                            sender, senderId, args: [], argsString: '',
                        };
                        await runCommandRouter(ctx, 'today', bot, sendTelegramMessage);
                        return;
                    }

                    if (!agentMessage) {
                        await sendTelegramMessage(msg.chat.id,
                            `You're talking to ${agentName}. What would you like to say?\n\nExample: @${mention} what should I do today`,
                            { reply_to_message_id: msg.message_id }
                        );
                        return;
                    }

                    log('INFO', `[ROUTER] @${mention} → agent '${agentId}' (${agentName}): ${agentMessage.substring(0, 60)}`);
                    await bot.sendChatAction(msg.chat.id, 'typing');

                    await fetch(`${API_BASE}/api/message`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            channel: 'telegram',
                            sender,
                            senderId,
                            message: agentMessage,
                            messageId: queueMessageId,
                            agent: agentId,
                        }),
                    });

                    pendingMessages.set(queueMessageId, {
                        chatId: msg.chat.id,
                        messageId: msg.message_id,
                        timestamp: Date.now(),
                    });
                } else {
                    // @mention didn't resolve — tell the user what's available
                    const hint = [
                        `Unknown agent "@${mention}".`,
                        '',
                        'Available shortcuts:',
                        '@pa or @assistant — Personal Assistant (reminders, today, follow-ups)',
                        '@job or @jobs — Job Agent (PM jobs, search, visa filter)',
                        '@<agent_id> — Any configured agent by ID',
                        '',
                        'Type /agents to see all configured agents and their prefixes.',
                    ].join('\n');
                    await sendTelegramMessage(msg.chat.id, hint, { reply_to_message_id: msg.message_id });
                }
                return;
            }

            // ── Command router ───────────────────────────────────────────────
            const { command, argsString, args } = parseMessage(trimmedText);
            const ctx: CommandContext = {
                chatId: msg.chat.id,
                messageId: msg.message_id,
                sender,
                senderId,
                args,
                argsString,
            };
            log('DEBUG', `[ROUTER] Dispatching command: "${command}" args=${JSON.stringify(args)}`);
            const handled = await runCommandRouter(ctx, command, bot, sendTelegramMessage);
            log('DEBUG', `[ROUTER] Command "${command}" handled=${handled}`);
            if (handled) return;

            // ── Fallback ─────────────────────────────────────────────────────
            const fallback = [
                `I didn't understand "${trimmedText.substring(0, 40)}${trimmedText.length > 40 ? '…' : ''}".`,
                '',
                'Try:',
                '  @pa what should I do today',
                '  @job refresh jobs',
                '  today — see reminders and overdue items',
                '  jobs — search PM jobs',
                '',
                'Type /help for the full command list.',
            ].join('\n');
            await sendTelegramMessage(msg.chat.id, fallback, { reply_to_message_id: msg.message_id });
            return;
        }

        // Show typing indicator
        await bot.sendChatAction(msg.chat.id, 'typing');

        // Build message text with file references
        let fullMessage = messageText;
        if (downloadedFiles.length > 0) {
            const fileRefs = downloadedFiles.map(f => `[file: ${f}]`).join('\n');
            fullMessage = fullMessage ? `${fullMessage}\n\n${fileRefs}` : fileRefs;
        }

        // Write to queue via API
        await fetch(`${API_BASE}/api/message`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                channel: 'telegram',
                sender,
                senderId,
                message: fullMessage,
                messageId: queueMessageId,
                files: downloadedFiles.length > 0 ? downloadedFiles : undefined,
            }),
        });

        log('INFO', `Queued message ${queueMessageId}`);

        // Store pending message for response
        pendingMessages.set(queueMessageId, {
            chatId: msg.chat.id,
            messageId: msg.message_id,
            timestamp: Date.now(),
        });

        // Clean up old pending messages (older than 10 minutes)
        const tenMinutesAgo = Date.now() - (10 * 60 * 1000);
        for (const [id, data] of pendingMessages.entries()) {
            if (data.timestamp < tenMinutesAgo) {
                pendingMessages.delete(id);
            }
        }

    } catch (error) {
        log('ERROR', `Message handling error: ${(error as Error).message}`);
    }
});

// Watch for responses via API
async function checkOutgoingQueue(): Promise<void> {
    if (processingOutgoingQueue) {
        return;
    }

    processingOutgoingQueue = true;

    try {
        const res = await fetch(`${API_BASE}/api/responses/pending?channel=telegram`);
        if (!res.ok) return;
        const responses = await res.json() as any[];

        for (const resp of responses) {
            try {
                const responseText = resp.message;
                const messageId = resp.messageId;
                const sender = resp.sender;
                const senderId = resp.senderId;
                const files: string[] = resp.files || [];

                // Find pending message, or fall back to senderId for proactive messages
                const pending = pendingMessages.get(messageId);
                const targetChatId = pending?.chatId ?? (senderId ? Number(senderId) : null);

                if (targetChatId && !Number.isNaN(targetChatId)) {
                    // Send any attached files first
                    if (files.length > 0) {
                        for (const file of files) {
                            try {
                                if (!fs.existsSync(file)) continue;
                                const ext = path.extname(file).toLowerCase();
                                if (['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext)) {
                                    await bot.sendPhoto(targetChatId, file);
                                } else if (['.mp3', '.ogg', '.wav', '.m4a'].includes(ext)) {
                                    await bot.sendAudio(targetChatId, file);
                                } else if (['.mp4', '.avi', '.mov', '.webm'].includes(ext)) {
                                    await bot.sendVideo(targetChatId, file);
                                } else {
                                    await bot.sendDocument(targetChatId, file);
                                }
                                log('INFO', `Sent file to Telegram: ${path.basename(file)}`);
                            } catch (fileErr) {
                                log('ERROR', `Failed to send file ${file}: ${(fileErr as Error).message}`);
                            }
                        }
                    }

                    // Split message if needed (Telegram 4096 char limit)
                    if (responseText) {
                        const chunks = splitMessage(responseText);

                        if (chunks.length > 0) {
                            await sendTelegramMessage(targetChatId, chunks[0]!, pending
                                ? { reply_to_message_id: pending.messageId }
                                : {},
                            );
                        }
                        for (let i = 1; i < chunks.length; i++) {
                            await sendTelegramMessage(targetChatId, chunks[i]!);
                        }
                    }

                    log('INFO', `Sent ${pending ? 'response' : 'proactive message'} to ${sender} (${responseText.length} chars${files.length > 0 ? `, ${files.length} file(s)` : ''})`);

                    if (pending) pendingMessages.delete(messageId);
                    await fetch(`${API_BASE}/api/responses/${resp.id}/ack`, { method: 'POST' });
                } else {
                    log('WARN', `No pending message for ${messageId} and no valid senderId, acking`);
                    await fetch(`${API_BASE}/api/responses/${resp.id}/ack`, { method: 'POST' });
                }
            } catch (error) {
                log('ERROR', `Error processing response ${resp.id}: ${(error as Error).message}`);
                // Don't ack on error, will retry next poll
            }
        }
    } catch (error) {
        log('ERROR', `Outgoing queue error: ${(error as Error).message}`);
    } finally {
        processingOutgoingQueue = false;
    }
}

// Check outgoing queue every second
setInterval(checkOutgoingQueue, 1000);

// Refresh typing indicator every 4 seconds for pending messages
setInterval(() => {
    for (const [, data] of pendingMessages.entries()) {
        bot.sendChatAction(data.chatId, 'typing').catch(() => {
            // Ignore typing errors silently
        });
    }
}, 4000);

// Handle polling errors
bot.on('polling_error', (error: Error) => {
    log('ERROR', `Polling error: ${error.message}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
    log('INFO', 'Shutting down Telegram client...');
    bot.stopPolling();
    process.exit(0);
});

process.on('SIGTERM', () => {
    log('INFO', 'Shutting down Telegram client...');
    bot.stopPolling();
    process.exit(0);
});

// Start
log('INFO', 'Starting Telegram client...');
