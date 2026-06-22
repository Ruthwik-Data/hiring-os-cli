import dotenv from 'dotenv';
import path from 'path';
// Load .env from repo root when running locally; on Railway/Fly env vars come
// from the platform and dotenv simply finds nothing — both cases work correctly.
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env.secrets'), override: false });

export function getEnv(names: string | string[], defaultValue: string = ''): string {
    const keys = Array.isArray(names) ? names : [names];
    for (const key of keys) {
        const val = process.env[key];
        if (val !== undefined && val !== null) {
            const trimmed = val.trim().replace(/^["'](.*)["']$/, '$1').trim();
            if (trimmed) return trimmed;
        }
    }
    return defaultValue;
}

export function requireEnv(names: string | string[]): string {
    const val = getEnv(names);
    if (!val) {
        const keyDesc = Array.isArray(names) ? names.join(' OR ') : names;
        throw new Error(`Missing required environment variable: ${keyDesc}`);
    }
    return val;
}

function extractSheetId(val: string): string {
    if (!val) return val;
    // Handle full spreadsheet URLs
    if (val.includes('/spreadsheets/d/')) {
        const parts = val.split('/spreadsheets/d/');
        if (parts[1]) return parts[1].split('/')[0];
    }
    // Handle IDs with trailing path like "/edit?gid=0#gid=0"
    if (val.includes('/')) {
        return val.split('/')[0];
    }
    return val;
}

export const config = {
    serperApiKey: getEnv(['SERPER_API_KEY', 'SERP_API_KEY']),
    serpProvider: getEnv(['SERP_PROVIDER'], 'serper'),
    googleServiceAccountJson: getEnv(['GOOGLE_SERVICE_ACCOUNT_JSON']),
    googleServiceAccountFile: getEnv(['GOOGLE_SERVICE_ACCOUNT_FILE']),
    googleSheetId: extractSheetId(getEnv(['GOOGLE_SHEETS_ID', 'GOOGLE_SHEET_ID'])),
    googleSheetTabJobs: getEnv(['GOOGLE_SHEET_TAB_JOBS', 'GOOGLE_SHEET_TAB_DAILY'], 'Jobs'),
    googleSheetTabInbox: getEnv(['GOOGLE_SHEET_TAB_INBOX'], 'Inbox'),
    googleSheetTabLinks: getEnv(['GOOGLE_SHEET_TAB_LINKS'], 'Links'),
    googleSheetTabLearning: getEnv(['GOOGLE_SHEET_TAB_LEARNING'], 'Learning'),
    telegramBotToken: getEnv(['TELEGRAM_BOT_TOKEN']),
    pmEngineApiUrl: getEnv(['PM_ENGINE_API_URL'], 'http://localhost:3777'),
    port: parseInt(getEnv(['TINYCLAW_API_PORT', 'PORT'], '3777'), 10),
    authPassword: getEnv(['TINYCLAW_PASSWORD']),
    ashbyCompanies: getEnv(['ASHBY_COMPANIES'], 'ramp,linear,retool,luma,cursor,replicate,stripe,figma,notion,zapier,webflow,canva,slack,github,gitlab,intercom,datadog,twilio,vercel,netlify,supabase,clerk,prisma,elastic,mongodb,miro,loom,discord,sendgrid,mixpanel,amplitude,huggingface,cohere,together,midjourney,manifest,posthog,segment,brex,rippling,carta,airtable,perplexity,anthropic,openai,openrouter,replicate,anyscale,workers,cloudflare,railway,heroku,fly,render,planetscale').split(',').map(c => c.trim()).filter(c => c),
    ashbyApiKey: getEnv(['ASHBY_API_KEY']),
    slackBotToken: getEnv(['SLACK_BOT_TOKEN']),
    slackJobsChannels: getEnv(['SLACK_JOBS_CHANNELS'], '').split(',').map(c => c.trim()).filter(c => c),
    adzunaAppId: getEnv(['ADZUNA_APP_ID']),
    adzunaApiKey: getEnv(['ADZUNA_API_KEY']),
    googleApiKey: getEnv(['GOOGLE_API_KEY']),
    googleCseId: getEnv(['GOOGLE_CSE_ID']),
};
