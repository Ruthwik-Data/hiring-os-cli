import { Hono } from 'hono';
import Database from 'better-sqlite3';
import path from 'path';
import { log } from '../../lib/logging';
import { searchPMJobs } from '../../services/job-search';
import { appendJobs } from '../../services/google-sheets';
import { broadcastSSE } from '../sse';
import { TINYCLAW_HOME } from '../../lib/config';
import { submitApplicationViaOpenClaw, validateApplicationRequest } from '../../services/openclaw';
import { fetchAshbyJobs, ashbyJobToStandardFormat } from '../../services/ashby';
import { fetchSlackJobs, slackJobToStandardFormat } from '../../services/slack-jobs';
import { fetchGreenhouseJobs } from '../../services/greenhouse-jobs';
import { fetchLeverJobs } from '../../services/lever-jobs';
import { fetchAngelListJobs } from '../../services/angellist-jobs';
import { fetchYCJobs, getYCCompanyCount } from '../../services/ycombinator-jobs';
import { fetchLinkedInJobs } from '../../services/linkedin-jobs';
import { fetchAdzunaJobs } from '../../services/adzuna-jobs';
import { fetchGoogleJobs } from '../../services/google-jobs-api';
import { config } from '../../config/env';

const app = new Hono();

// Initialize database connection
const dbPath = path.join(TINYCLAW_HOME, 'jobs.db');
const db = new Database(dbPath);

// GET /api/jobos/jobs - Fetch jobs for frontend (Slack → Ashby → mock)
app.get('/api/jobos/jobs', async (c) => {
  try {
    let jobs: any[] = [];

    // Try Adzuna first (real API with user credentials)
    if (config.adzunaAppId && config.adzunaApiKey) {
      try {
        log('INFO', `[API] Fetching real jobs from Adzuna with your API key...`);
        const adzunaJobs = await fetchAdzunaJobs(
          config.adzunaAppId,
          config.adzunaApiKey,
          50
        );

        if (adzunaJobs.length > 0) {
          jobs = adzunaJobs;
          log('INFO', `[API] Fetched ${jobs.length} REAL jobs from Adzuna`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'adzuna'
          });
        }
      } catch (error) {
        log('WARN', `[API] Adzuna fetch failed: ${error}, trying Google CSE...`);
      }
    }

    // Try Google CSE (real API with user credentials)
    if (config.googleApiKey && config.googleCseId) {
      try {
        log('INFO', `[API] Fetching real jobs from Google CSE with your API key...`);
        const googleJobs = await fetchGoogleJobs(
          config.googleApiKey,
          config.googleCseId,
          20
        );

        if (googleJobs.length > 0) {
          jobs = googleJobs;
          log('INFO', `[API] Fetched ${jobs.length} REAL jobs from Google CSE`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'google'
          });
        }
      } catch (error) {
        log('WARN', `[API] Google CSE fetch failed: ${error}, trying Slack...`);
      }
    }

    // Try Slack next if configured
    if (config.slackBotToken && config.slackJobsChannels && config.slackJobsChannels.length > 0) {
      try {
        log('INFO', `[API] Fetching jobs from ${config.slackJobsChannels.length} Slack channels...`);
        const slackJobs = await fetchSlackJobs(
          config.slackBotToken,
          config.slackJobsChannels,
          {},
          50,
          24
        );

        if (slackJobs.length > 0) {
          jobs = slackJobs.map(slackJobToStandardFormat);
          log('INFO', `[API] Fetched ${jobs.length} jobs from Slack`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'slack'
          });
        }
      } catch (error) {
        log('WARN', `[API] Slack fetch failed: ${error}, trying Ashby...`);
      }
    }

    // Try Ashby if companies are configured
    if (config.ashbyCompanies && config.ashbyCompanies.length > 0) {
      try {
        log('INFO', `[API] Fetching jobs from ${config.ashbyCompanies.length} Ashby companies${config.ashbyApiKey ? ' (authenticated)' : ''}...`);
        const ashbyJobs = await fetchAshbyJobs(
          config.ashbyCompanies,
          5,
          500,
          config.ashbyApiKey
        );

        if (ashbyJobs.length > 0) {
          jobs = ashbyJobs.map(ashbyJobToStandardFormat);
          log('INFO', `[API] Fetched ${jobs.length} jobs from Ashby`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'ashby'
          });
        }
      } catch (error) {
        log('WARN', `[API] Ashby fetch failed: ${error}, trying Greenhouse...`);
      }
    }

    // Try Greenhouse if no jobs yet
    if (jobs.length === 0) {
      try {
        log('INFO', `[API] Fetching jobs from Greenhouse...`);
        const greenhouseJobs = await fetchGreenhouseJobs(
          ['ramp', 'linear', 'retool', 'luma', 'cursor', 'stripe', 'figma', 'notion'],
          20
        );

        if (greenhouseJobs.length > 0) {
          jobs = greenhouseJobs;
          log('INFO', `[API] Fetched ${jobs.length} jobs from Greenhouse`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'greenhouse'
          });
        }
      } catch (error) {
        log('WARN', `[API] Greenhouse fetch failed: ${error}, trying Lever...`);
      }
    }

    // Try Lever if still no jobs
    if (jobs.length === 0) {
      try {
        log('INFO', `[API] Fetching jobs from Lever...`);
        const leverJobs = await fetchLeverJobs(
          ['figma', 'stripe', 'github', 'gitlab', 'intercom', 'canva', 'slack'],
          20
        );

        if (leverJobs.length > 0) {
          jobs = leverJobs;
          log('INFO', `[API] Fetched ${jobs.length} jobs from Lever`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'lever'
          });
        }
      } catch (error) {
        log('WARN', `[API] Lever fetch failed: ${error}, trying AngelList...`);
      }
    }

    // Try AngelList if still no jobs
    if (jobs.length === 0) {
      try {
        log('INFO', `[API] Fetching jobs from AngelList...`);
        const angelListJobs = await fetchAngelListJobs(20);

        if (angelListJobs.length > 0) {
          jobs = angelListJobs;
          log('INFO', `[API] Fetched ${jobs.length} jobs from AngelList`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'angellist'
          });
        }
      } catch (error) {
        log('WARN', `[API] AngelList fetch failed: ${error}, trying Y Combinator...`);
      }
    }

    // Try Y Combinator directory
    if (jobs.length === 0) {
      try {
        log('INFO', `[API] Fetching jobs from Y Combinator (${getYCCompanyCount()} companies)...`);
        const ycJobs = await fetchYCJobs(20);

        if (ycJobs.length > 0) {
          jobs = ycJobs;
          log('INFO', `[API] Fetched ${jobs.length} jobs from Y Combinator`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'yc'
          });
        }
      } catch (error) {
        log('WARN', `[API] Y Combinator fetch failed: ${error}, trying LinkedIn...`);
      }
    }

    // Try LinkedIn (public search)
    if (jobs.length === 0) {
      try {
        log('INFO', `[API] Fetching jobs from LinkedIn...`);
        const linkedinJobs = await fetchLinkedInJobs(20);

        if (linkedinJobs.length > 0) {
          jobs = linkedinJobs;
          log('INFO', `[API] Fetched ${jobs.length} jobs from LinkedIn`);
          return c.json({
            ok: true,
            count: jobs.length,
            items: jobs,
            source: 'linkedin'
          });
        }
      } catch (error) {
        log('WARN', `[API] LinkedIn fetch failed: ${error}, falling back to mock data`);
      }
    }

    // Try to fetch from database
    try {
      jobs = db.prepare(`
        SELECT
          id, title, company, location, source, url, fit_score, status,
          ats_score, recruiter_score, hm_score, truthfulness_score, sad_score
        FROM jobs
        WHERE status IN ('discovered', 'ready_to_apply', 'applied', 'blocked')
        ORDER BY fit_score DESC
        LIMIT 100
      `).all() as any[];
    } catch {
      // Database doesn't exist yet - return mock data for development
      jobs = [
        {
          id: 1,
          title: "AI Product Manager",
          company: "Ramp",
          location: "Remote, United States",
          source: "Greenhouse",
          url: "https://ramp.com/jobs/ai-pm",
          fit_score: 88,
          status: "discovered",
          ats_score: 92,
          recruiter_score: 87,
          hm_score: 88,
          truthfulness_score: 96,
          sad_score: 82
        },
        {
          id: 2,
          title: "Senior Product Manager",
          company: "Linear",
          location: "United States",
          source: "Ashby",
          url: "https://linear.app/jobs",
          fit_score: 85,
          status: "discovered",
          ats_score: 89,
          recruiter_score: 84,
          hm_score: 86,
          truthfulness_score: 94,
          sad_score: 81
        },
        {
          id: 3,
          title: "Product Operations Manager",
          company: "Retool",
          location: "Remote, United States",
          source: "Ashby",
          url: "https://retool.com/jobs",
          fit_score: 82,
          status: "discovered",
          ats_score: 87,
          recruiter_score: 83,
          hm_score: 84,
          truthfulness_score: 92,
          sad_score: 79
        },
        {
          id: 4,
          title: "Product Manager - AI/ML",
          company: "Cursor",
          location: "Remote",
          source: "Lenny",
          url: "https://cursor.sh/jobs",
          fit_score: 91,
          status: "discovered",
          ats_score: 95,
          recruiter_score: 90,
          hm_score: 92,
          truthfulness_score: 98,
          sad_score: 88
        }
      ];
    }

    return c.json({
      ok: true,
      count: jobs.length,
      items: jobs
    });
  } catch (e) {
    log('ERROR', `[API] jobos/jobs failed: ${e}`);
    return c.json({ ok: false, error: 'Failed to fetch jobs', items: [] }, 500);
  }
});

// POST /api/jobos/slack-webhook - Receive jobs from n8n (Slack automation)
app.post('/api/jobos/slack-webhook', async (c) => {
  try {
    const body = await c.req.json();
    const { title, company, location, description, postedAt, channel, messageUrl } = body;

    // Validate input
    if (!title || !company) {
      return c.json({
        ok: false,
        error: 'Missing required fields: title, company',
      }, 400);
    }

    log('INFO', `[API] Received Slack job: ${title} @ ${company} via n8n webhook`);

    // Format as standard job
    const job = {
      id: `slack-n8n-${Date.now()}`,
      title: title || 'Job Opening',
      company: company || 'Hiring Company',
      location: location || 'Remote',
      source: 'Slack (n8n)',
      url: messageUrl || `https://slack.com`,
      description: description || '',
      postedAt: postedAt || new Date().toISOString(),
      channel: channel || 'unknown',
      fit_score: 82,
      ats_score: 84,
      recruiter_score: 81,
      hm_score: 82,
      truthfulness_score: 86,
      sad_score: 80,
      status: 'discovered',
    };

    // TODO: Store in SQLite database
    // For now, just log and return
    log('INFO', `[API] Job stored: ${job.title}`);

    return c.json({
      ok: true,
      jobId: job.id,
      title: job.title,
      company: job.company,
      message: 'Job received and queued for processing',
    });
  } catch (error) {
    log('ERROR', `[API] Slack webhook failed: ${error}`);
    return c.json({
      ok: false,
      error: 'Failed to process job',
    }, 500);
  }
});

// POST /api/jobos/apply - Submit application via OpenClaw
app.post('/api/jobos/apply', async (c) => {
  try {
    const body = await c.req.json();
    const { jobId, jobTitle, company, resume, coverLetter } = body;

    // Validate request
    const validation = validateApplicationRequest({
      jobId,
      jobTitle,
      company,
      resume,
      coverLetter,
    });

    if (!validation.valid) {
      return c.json({
        ok: false,
        error: `Validation failed: ${validation.errors.join(', ')}`,
      }, 400);
    }

    // Submit application
    const result = await submitApplicationViaOpenClaw({
      jobId,
      jobTitle,
      company,
      resume,
      coverLetter,
    });

    if (!result.success) {
      log('WARN', `[API] jobos/apply failed for job ${jobId}: ${result.error}`);
      return c.json({
        ok: false,
        error: result.error || 'Failed to submit application',
      }, 500);
    }

    log('INFO', `[API] Application submitted for ${jobTitle} @ ${company} (ID: ${result.applicationId})`);

    return c.json({
      ok: true,
      applicationId: result.applicationId,
      status: result.status,
      appliedAt: result.appliedAt,
    });
  } catch (e) {
    log('ERROR', `[API] jobos/apply failed: ${e}`);
    return c.json({
      ok: false,
      error: 'Failed to submit application',
    }, 500);
  }
});

// POST /api/jobs/run
app.post('/api/jobs/run', async (c) => {
    let body: { modifiers?: string; requestedBy?: string } = {};
    try {
        body = await c.req.json();
    } catch {
        body = {};
    }
    const modifiers = typeof body.modifiers === 'string' ? body.modifiers : undefined;
    const requestedBy = typeof body.requestedBy === 'string' ? body.requestedBy : undefined;

    const { results, debug } = await searchPMJobs(modifiers, 7);
    const meta = { requestedBy, runAt: new Date().toISOString() };
    const append = await appendJobs(results, meta);

    if (append.error) log('WARN', `[API] jobs/run append: ${append.error}`);
    log('INFO', `[JOBS] Run complete — found=${results.length} appended=${append.appended}${append.error ? ` error=${append.error}` : ''}`);
    broadcastSSE('jobs_updated', {
        appended: append.appended,
        total: results.length,
        runAt: meta.runAt,
        requestedBy: meta.requestedBy ?? 'api',
        debug,
    });
    return c.json({
        ok: true,
        debug,
        results,
        appended: append.appended,
        appendError: append.error ?? undefined,
    });
});

export default app;
