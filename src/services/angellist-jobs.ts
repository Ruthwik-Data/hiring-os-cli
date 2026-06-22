import { log } from '../lib/logging';

/**
 * AngelList Job Discovery
 * Fetch jobs from startup-focused AngelList
 */

export interface StandardJob {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  url: string;
  description: string;
  fit_score: number;
  ats_score: number;
  recruiter_score: number;
  hm_score: number;
  truthfulness_score: number;
  sad_score: number;
  status: string;
}

const ANGELLIST_API = 'https://api.angel.co/v1/opportunities';

const ANGELLIST_TAGS = [
  'product-manager',
  'product-lead',
  'head-of-product',
  'founding-product',
  'ai',
  'machine-learning',
  'b2b-saas',
];

export async function fetchAngelListJobs(limit: number = 50): Promise<StandardJob[]> {
  const jobs: StandardJob[] = [];

  log('INFO', `[ANGELLIST] Fetching jobs from AngelList...`);

  try {
    for (const tag of ANGELLIST_TAGS) {
      try {
        // AngelList public API (check current docs)
        const response = await fetch(
          `${ANGELLIST_API}?tags=${tag}&limit=${limit}`
        );

        if (!response.ok) {
          log('DEBUG', `[ANGELLIST] Tag ${tag} returned ${response.status}`);
          continue;
        }

        const data = (await response.json()) as any;
        const jobList = data.opportunities || [];

        log('DEBUG', `[ANGELLIST] Tag ${tag} has ${jobList.length} jobs`);

        for (const job of jobList) {
          if (
            job.title?.toLowerCase().includes('product') ||
            job.title?.toLowerCase().includes('pm')
          ) {
            jobs.push(angelListJobToStandardFormat(job));
          }
        }
      } catch (error) {
        log('WARN', `[ANGELLIST] Error fetching tag ${tag}: ${error}`);
        continue;
      }
    }
  } catch (error) {
    log('WARN', `[ANGELLIST] Fetch failed: ${error}`);
  }

  log('INFO', `[ANGELLIST] Fetched ${jobs.length} jobs from AngelList`);
  return jobs;
}

export function angelListJobToStandardFormat(job: any): StandardJob {
  return {
    id: `angellist-${job.id}`,
    title: job.title,
    company: job.company?.name || 'Unknown Startup',
    location: job.location || 'Remote',
    source: 'AngelList',
    url: job.url || `https://angel.co/company/${job.company?.slug}/jobs`,
    description: job.description || job.title,
    fit_score: calculateFitScore(job),
    ats_score: 88,
    recruiter_score: 85,
    hm_score: 87,
    truthfulness_score: 94,
    sad_score: 90, // AngelList = startups, high SAD score
    status: 'discovered',
  };
}

function calculateFitScore(job: any): number {
  let score = 75;

  const title = job.title?.toLowerCase() || '';

  if (title.includes('founding')) score += 15; // Founding roles are premium on AngelList
  if (title.includes('senior')) score += 5;
  if (title.includes('ai') || title.includes('ml')) score += 8;
  if (title.includes('strategy')) score += 3;
  if (title.includes('head of')) score += 8;

  const location = job.location?.toLowerCase() || '';
  if (location.includes('remote')) score += 3;
  if (location.includes('san francisco')) score += 2;

  // Startup stage bonus
  if (job.company?.stage?.toLowerCase().includes('seed')) score += 5;
  if (job.company?.stage?.toLowerCase().includes('series a')) score += 3;

  return Math.min(score, 95);
}
