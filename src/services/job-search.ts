/**
 * Job Search: PM-focused, multi-source, 7-day filter, de-duped.
 * Env: ADZUNA_APP_ID, ADZUNA_API_KEY, GOOGLE_API_KEY, GOOGLE_CSE_ID.
 */
import { config } from '../config/env.js';

let serperWarningLogged = false;

export type JobResult = {
    title: string;
    company: string;
    location: string;
    source: string;
    postedAt: string;
    url: string;
    snippet?: string;
    visa_status?: string;
    visa_reason?: string;
};

const PM_QUERY_CORE = '"product manager" OR "senior product manager" OR "ai product manager" OR "product strategy" OR "product strategist"';
const PM_QUERY_TECHNICAL = '"technical product manager" OR "founding pm" OR "ai pm" OR "platform product manager" OR "growth product manager"';
const FETCH_TIMEOUT_MS = 10000;
const MAX_RESULTS = 50;
const CSE_SITES = 'site:dice.com/jobs OR site:builtin.com/jobs OR site:jobs.ycombinator.com OR site:welcometothejungle.com OR site:greenhouse.io OR site:lever.co OR site:ashbyhq.com OR site:workable.com';

/** Remove fragment, tracking params, lowercase host, trim trailing slash. */
function normalizeUrl(url: string): string {
    try {
        const u = new URL(url);
        u.hash = '';
        const drop = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref', 'source', 'campaign', 'gh_src'];
        u.searchParams.forEach((_, key) => {
            const lower = key.toLowerCase();
            if (lower.startsWith('utm_') || drop.includes(lower)) u.searchParams.delete(key);
        });
        u.hostname = u.hostname.toLowerCase();
        let s = u.toString();
        if (s.endsWith('/')) s = s.slice(0, -1);
        return s;
    } catch {
        return url;
    }
}

function normalizeFallbackKey(title: string, company: string, location: string): string {
    return `${(title || '').toLowerCase().trim()}|${(company || '').toLowerCase().trim()}|${(location || '').toLowerCase().trim()}`;
}

/**
 * Estimate visa sponsorship status from snippet text.
 * Mirrors the Python 5-way logic in filters.py so Node.js-written jobs also
 * get useful visa signals rather than always "unknown".
 */
function estimateVisaStatus(snippet: string): { status: string; reason: string } {
    const s = (snippet || '').toLowerCase();
    const h1bKw = s.includes('h1b') || s.includes('h-1b');
    const strongKw = ['visa sponsorship', 'willing to sponsor', 'will sponsor', 'sponsorship available', 'open to sponsorship'].some(k => s.includes(k));
    const softKw = ['work authorization support', 'immigration support', 'opt', 'cpt'].some(k => s.includes(k));
    const noSponsor = ['no sponsorship', 'sponsorship not available', 'must be a us citizen', 'must be us citizen', 'green card only', 'us citizenship required', 'security clearance required'].some(k => s.includes(k));
    if (noSponsor) return { status: 'not-sponsored', reason: 'Explicitly states no sponsorship or requires US citizenship' };
    if (h1bKw && strongKw) return { status: 'sponsored', reason: 'Explicitly offers H1B visa sponsorship' };
    if (strongKw) return { status: 'sponsored', reason: 'Offers visa sponsorship' };
    if (h1bKw) return { status: 'h1b-friendly', reason: 'H1B mentioned in job posting' };
    if (softKw) return { status: 'likely-friendly', reason: 'Mentions OPT/CPT or work authorization support' };
    return { status: 'unknown', reason: 'No visa information found in posting' };
}

/** Stable dedupe key for a job: normalized URL or fallback to title|company|location. */
export function getJobKey(job: JobResult): string {
    try {
        const u = normalizeUrl(job.url);
        if (u && u !== '') return u;
    } catch { /* ignore */ }
    return normalizeFallbackKey(job.title, job.company, job.location);
}

function isWithinDays(isoOrTimestamp: string | number | undefined, days: number): boolean {
    if (isoOrTimestamp == null) return false;
    let ms: number;
    if (typeof isoOrTimestamp === 'number') ms = isoOrTimestamp;
    else ms = new Date(isoOrTimestamp).getTime();
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return ms >= cutoff;
}

async function fetchSerper(query: string): Promise<JobResult[]> {
    const apiKey = config.serperApiKey;
    if (!apiKey) {
        if (!serperWarningLogged) {
            console.warn('SERPER_API_KEY missing — Serper search disabled');
            serperWarningLogged = true;
        }
        return [];
    }

    try {
        const res = await fetch(`https://google.serper.dev/search`, {
            method: 'POST',
            headers: {
                'X-API-KEY': apiKey,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ q: query, num: 10 }),
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) {
            const msg = await res.text().catch(() => '');
            console.warn(`Serper HTTP ${res.status}: ${msg}`);
            return [];
        }

        const data = (await res.json()) as any;
        const organic = data.organic || [];
        const jobs: JobResult[] = [];

        for (const it of organic) {
            const title = String(it.title ?? '').trim();
            const link = String(it.link ?? '').trim();
            if (!title || !link) continue;

            const snippet = String(it.snippet ?? '').trim();

            // Extract company from title patterns:
            // "Senior PM at Stripe" → "Stripe"
            // "Senior PM | Google" → "Google"
            // "Senior PM - Acme Corp | Site" → skip (ambiguous)
            let company = '';
            const atMatch = title.match(/\bat\s+([^|\n,]+)/i);
            const pipeMatch = title.match(/\|\s*([^|]+?)\s*$/);
            if (atMatch?.[1]?.trim()) company = atMatch[1].trim().slice(0, 100);
            else if (pipeMatch?.[1]?.trim()) company = pipeMatch[1].trim().slice(0, 100);

            // Location: Serper snippet is job description text, not "Company - Location".
            // Since the query always includes "USA", default to "United States".
            // Use structured attributes if present (rare but possible).
            const attrs = (it.attributes as Record<string, string> | undefined) ?? {};
            const location = attrs['location'] || attrs['Location'] || 'United States';

            const snip = snippet.slice(0, 300);
            const visa = estimateVisaStatus(snip);
            jobs.push({
                title,
                company,
                location,
                source: 'serper',
                postedAt: new Date().toISOString().slice(0, 10),
                url: link,
                snippet: snip,
                visa_status: visa.status,
                visa_reason: visa.reason,
            });
        }
        return jobs;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`Serper fetch error: ${msg}`);
        return [];
    }
}

async function fetchAdzunaPM(modifiers: string, days: number, page: number = 1): Promise<{ jobs: JobResult[]; error?: string }> {
    const appId = process.env.ADZUNA_APP_ID;
    const appKey = process.env.ADZUNA_API_KEY;
    if (!appId || !appKey) return { jobs: [], error: 'Missing ADZUNA_APP_ID or ADZUNA_API_KEY' };

    const q = (PM_QUERY_CORE + (modifiers ? ` ${modifiers}` : '')).replace(/"/g, '');
    const params = new URLSearchParams({
        app_id: appId,
        app_key: appKey,
        results_per_page: '50',
        what: q,
    });

    try {
        const res = await fetch(`https://api.adzuna.com/v1/api/jobs/us/search/${page}?${params}`, {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return { jobs: [], error: `Adzuna ${res.status}` };
        const data = (await res.json()) as { results?: unknown[] };
        const results = data.results || [];
        const jobs: JobResult[] = [];
        for (const item of results) {
            const r = item as Record<string, unknown>;
            const title = String(r.title ?? '').trim();
            let company = '';
            const comp = r.company;
            if (comp && typeof comp === 'object' && comp !== null && 'display_name' in comp) {
                company = String((comp as { display_name?: string }).display_name ?? '').trim();
            }
            let location = '';
            const loc = r.location;
            if (loc && typeof loc === 'object' && loc !== null) {
                const L = loc as Record<string, unknown>;
                location = String(L.display_name ?? '').trim();
                if (!location && Array.isArray(L.area)) location = (L.area as string[]).filter(Boolean).join(', ');
            }
            const url = String(r.redirect_url ?? r.url ?? '').trim();
            const created = r.created;
            let postedAt = '';
            if (created != null) postedAt = typeof created === 'string' ? created.slice(0, 10) : new Date(created as number).toISOString().slice(0, 10);
            if (!postedAt) postedAt = new Date().toISOString().slice(0, 10);

            if (!title || !url) continue;
            if (!isWithinDays(created as string | number | undefined, days)) continue;

            const snip = String(r.description ?? '').trim().slice(0, 300);
            const visa = estimateVisaStatus(snip);
            jobs.push({
                title,
                company: company || '—',
                location: location || '—',
                source: 'Adzuna',
                postedAt,
                url,
                snippet: snip || undefined,
                visa_status: visa.status,
                visa_reason: visa.reason,
            });
        }
        return { jobs };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { jobs: [], error: `Adzuna: ${msg}` };
    }
}

/** Interleave multiple source arrays round-robin, deduping by URL then title+company+location. */
function dedupeInterleaved(sources: JobResult[][], limit: number): JobResult[] {
    const seenUrl = new Set<string>();
    const seenFallback = new Set<string>();
    const out: JobResult[] = [];

    const maxLen = Math.max(0, ...sources.map(s => s.length));
    outer: for (let i = 0; i < maxLen; i++) {
        for (const src of sources) {
            if (i >= src.length) continue;
            const j = src[i];
            const urlKey = normalizeUrl(j.url);
            const fbKey = normalizeFallbackKey(j.title, j.company, j.location);
            if (!seenUrl.has(urlKey) && !seenFallback.has(fbKey)) {
                seenUrl.add(urlKey);
                seenFallback.add(fbKey);
                out.push(j);
                if (out.length >= limit) break outer;
            }
        }
    }
    return out;
}

export type SearchPMJobsDebug = {
    serperCount: number;
    serper2Count: number;
    adzunaCount: number;
    adzunaPage2Count: number;
    dedupedCount: number;
    returnedCount: number;
    days: number;
    serperError?: string;
    serper2Error?: string;
    adzunaError?: string;
    adzunaPage2Error?: string;
};

const SENIORITY_EXCLUDE_TITLES = [
    'director of product', 'director, product', 'head of product',
    'vp of product', 'vp, product', 'vice president of product',
    'vice president, product', 'chief product officer', ' cpo',
    'svp of product', 'svp, product', 'senior vice president',
    'evp of product', 'group product director',
];

const PM_ROLES = [
    'product manager',
    'senior product manager',
    'ai product manager',
    'technical product manager',
    'growth product manager',
    'associate product manager',
    'group product manager',
    'product strategy',
    'platform product manager',
    'product operations',
    'data product manager'
];

function filterPMAndRecent(jobs: JobResult[], days: number): JobResult[] {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return jobs.filter(j => {
        const t = j.title.toLowerCase();
        let isPM = false;
        for (const r of PM_ROLES) {
            if (t.includes(r)) { isPM = true; break; }
        }
        if (!isPM && t.includes('pm')) isPM = true;
        if (!isPM && t.includes('product')) isPM = true;
        if (!isPM) return false;

        // Exclude senior/executive roles (Director/VP/CPO etc.)
        if (SENIORITY_EXCLUDE_TITLES.some(s => t.includes(s))) return false;

        if (j.postedAt) {
            const ms = new Date(j.postedAt).getTime();
            if (!isNaN(ms) && ms < cutoff) return false;
        }

        const loc = j.location.toLowerCase();
        const isUS = loc.includes('usa') || loc.includes('united states') || loc.includes('us') || loc.includes('remote');
        if (!isUS && j.source === 'serper') return false;

        return true;
    });
}

/**
 * Search PM jobs from Serper (2 queries) + Adzuna (2 pages), run in parallel.
 * Sources are interleaved round-robin for visible source mix.
 * Filter: PM roles, posted within last `days` days (default 14). Max 50 results.
 */
export async function searchPMJobs(
    modifiers?: string,
    days: number = 14
): Promise<{ results: JobResult[]; debug: SearchPMJobsDebug }> {
    const mod = (modifiers ?? '').trim();
    // Query 1: broad PM search across ATS job boards
    const serperQuery1 = PM_QUERY_CORE + (mod ? ` ${mod}` : '') + ` USA (${CSE_SITES})`;
    // Query 2: technical/AI PM angle for more diverse coverage
    const serperQuery2 = PM_QUERY_TECHNICAL + (mod ? ` ${mod}` : '') + ' USA';

    const [s1Settled, s2Settled, a1Settled, a2Settled] = await Promise.allSettled([
        fetchSerper(serperQuery1).then(res => filterPMAndRecent(res, days)),
        fetchSerper(serperQuery2).then(res => filterPMAndRecent(res, days)),
        fetchAdzunaPM(mod, days, 1),
        fetchAdzunaPM(mod, days, 2),
    ]);

    const serperJobs1 = s1Settled.status === 'fulfilled' ? s1Settled.value : [];
    const serperJobs2 = s2Settled.status === 'fulfilled' ? s2Settled.value : [];
    const adzunaResult1 = a1Settled.status === 'fulfilled' ? a1Settled.value : { jobs: [] as JobResult[], error: String(a1Settled.reason) };
    const adzunaResult2 = a2Settled.status === 'fulfilled' ? a2Settled.value : { jobs: [] as JobResult[], error: String(a2Settled.reason) };

    // Interleave: Adzuna p1, Serper q1, Adzuna p2, Serper q2 — round-robin per slot
    const merged = dedupeInterleaved(
        [adzunaResult1.jobs, serperJobs1, adzunaResult2.jobs, serperJobs2],
        MAX_RESULTS
    );

    const debug: SearchPMJobsDebug = {
        serperCount: serperJobs1.length,
        serper2Count: serperJobs2.length,
        adzunaCount: adzunaResult1.jobs.length,
        adzunaPage2Count: adzunaResult2.jobs.length,
        dedupedCount: merged.length,
        returnedCount: merged.length,
        days,
    };
    if (s1Settled.status === 'rejected') debug.serperError = String(s1Settled.reason);
    if (s2Settled.status === 'rejected') debug.serper2Error = String(s2Settled.reason);
    if (adzunaResult1.error) debug.adzunaError = adzunaResult1.error;
    if (adzunaResult2.error) debug.adzunaPage2Error = adzunaResult2.error;

    return { results: merged, debug };
}

// Legacy export for Telegram that returns { jobs, errors } (no 7-day/PM filter).
export interface SearchJobsOptions { limit?: number; }
export interface SearchJobsResult { jobs: JobResult[]; errors: string[]; }

export async function searchJobs(query: string, opts?: SearchJobsOptions): Promise<SearchJobsResult> {
    const { results, debug } = await searchPMJobs(query, 7);
    const errors: string[] = [];
    if (debug.serperError) errors.push(debug.serperError);
    if (debug.adzunaError) errors.push(debug.adzunaError);
    return { jobs: results.slice(0, opts?.limit ?? 15), errors };
}
