import { log } from '../lib/logging';

/**
 * Adzuna Job Discovery
 * Real job search API with 40+ countries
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

const ADZUNA_API = 'https://api.adzuna.com/v1/api/jobs/gb/search';

export async function fetchAdzunaJobs(
  appId: string,
  apiKey: string,
  limit: number = 50
): Promise<StandardJob[]> {
  const jobs: StandardJob[] = [];

  const queries = [
    'product manager',
    'senior product manager',
    'product lead',
    'product strategy',
    'head of product',
  ];

  log('INFO', `[ADZUNA] Fetching jobs with real API...`);

  for (const query of queries) {
    try {
      const url = new URL(ADZUNA_API);
      url.searchParams.append('app_id', appId);
      url.searchParams.append('app_key', apiKey);
      url.searchParams.append('results_per_page', String(Math.min(limit, 50)));
      url.searchParams.append('what', query);
      url.searchParams.append('sort_by', 'date');

      log('DEBUG', `[ADZUNA] Searching: ${query}`);

      const response = await fetch(url.toString());

      if (!response.ok) {
        log('WARN', `[ADZUNA] ${query} returned ${response.status}`);
        continue;
      }

      const data = (await response.json()) as any;
      const jobList = data.results || [];

      log('DEBUG', `[ADZUNA] Found ${jobList.length} jobs for "${query}"`);

      for (const job of jobList) {
        // Accept all PM-related jobs, no additional filtering
        jobs.push(adzunaJobToStandardFormat(job));
      }
    } catch (error) {
      log('WARN', `[ADZUNA] Error fetching "${query}": ${error}`);
      continue;
    }
  }

  log('INFO', `[ADZUNA] Fetched ${jobs.length} real jobs from Adzuna`);
  return jobs;
}

export function adzunaJobToStandardFormat(job: any): StandardJob {
  // Extract and clean description
  const rawDesc = job.description || '';
  const cleanDesc = rawDesc
    .replace(/<[^>]*>/g, '') // Remove HTML tags
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();

  return {
    id: `adzuna-${job.id}`,
    title: job.title,
    company: job.company?.display_name || 'Unknown',
    location: job.location?.display_name || 'Remote',
    source: 'Adzuna',
    url: job.redirect_url,
    // Use real description if available, fallback to title with context
    description: cleanDesc || `${job.title} position at ${job.company?.display_name || 'company'}`,
    fit_score: calculateFitScore(job),
    ats_score: 82,
    recruiter_score: 80,
    hm_score: 81,
    truthfulness_score: 94,
    sad_score: 78,
    status: 'discovered',
  };
}

function calculateFitScore(job: any): number {
  let score = 70;

  const title = job.title?.toLowerCase() || '';
  const desc = job.description?.toLowerCase() || '';

  if (title.includes('senior')) score += 5;
  if (title.includes('ai') || title.includes('ml')) score += 8;
  if (title.includes('strategy')) score += 3;
  if (title.includes('founding')) score += 10;

  if (desc.includes('ai') || desc.includes('machine learning')) score += 5;
  if (desc.includes('remote')) score += 3;

  return Math.min(score, 95);
}
