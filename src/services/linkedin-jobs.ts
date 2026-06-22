import { log } from '../lib/logging';

/**
 * LinkedIn Job Discovery
 * Fetch jobs from LinkedIn (public search results)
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

const LINKEDIN_SEARCH_QUERIES = [
  'product manager AI',
  'product manager machine learning',
  'senior product manager',
  'product manager startup',
  'AI PM',
  'product strategy',
  'founding product',
  'head of product',
];

const PM_KEYWORDS = [
  'product manager',
  'product lead',
  'product director',
  'head of product',
  'chief product',
  'pm',
];

export async function fetchLinkedInJobs(limit: number = 50): Promise<StandardJob[]> {
  const jobs: StandardJob[] = [];

  log('INFO', `[LINKEDIN] Starting job search...`);

  for (const query of LINKEDIN_SEARCH_QUERIES) {
    try {
      // LinkedIn public search (no auth required for basic scraping)
      const url = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(query)}`;

      log('DEBUG', `[LINKEDIN] Searching: ${query}`);

      // Note: This would require LinkedIn API access or web scraping
      // For now, we'll demonstrate the structure
      // In production, use LinkedIn API or a scraping service
    } catch (error) {
      log('WARN', `[LINKEDIN] Search failed for "${query}": ${error}`);
      continue;
    }
  }

  log('INFO', `[LINKEDIN] Fetched ${jobs.length} jobs from LinkedIn`);
  return jobs;
}

export function linkedinJobToStandardFormat(job: any): StandardJob {
  return {
    id: `linkedin-${job.id}`,
    title: job.title,
    company: job.company,
    location: job.location || 'Remote',
    source: 'LinkedIn',
    url: job.url,
    description: job.description || job.title,
    fit_score: calculateFitScore(job),
    ats_score: 85,
    recruiter_score: 82,
    hm_score: 83,
    truthfulness_score: 93,
    sad_score: 82,
    status: 'discovered',
  };
}

function calculateFitScore(job: any): number {
  let score = 72;

  const title = job.title?.toLowerCase() || '';

  if (title.includes('senior')) score += 5;
  if (title.includes('ai') || title.includes('ml')) score += 8;
  if (title.includes('strategy')) score += 3;
  if (title.includes('founding')) score += 10;
  if (title.includes('early')) score += 5;
  if (title.includes('head of')) score += 8;

  const location = job.location?.toLowerCase() || '';
  if (location.includes('remote')) score += 3;
  if (location.includes('san francisco')) score += 2;
  if (location.includes('new york')) score += 1;

  return Math.min(score, 95);
}
