import { log } from '../lib/logging';

/**
 * Lever Job Discovery
 * Fetch jobs from Lever job boards
 */

interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  categories: {
    level?: string;
    team?: string;
    location?: string;
  };
  description: string;
  descriptionPlain: string;
}

const LEVER_API = 'https://api.lever.co/v0/postings/companies';

const LEVER_COMPANIES = {
  // Tier 1: AI/PM
  figma: 'figma',
  notion: 'notion',
  cursor: 'cursor',
  perplexity: 'perplexity',
  // Tier 2: Dev Tools
  stripe: 'stripe',
  twilio: 'twilio',
  github: 'github',
  gitlab: 'gitlab',
  vercel: 'vercel',
  netlify: 'netlify',
  supabase: 'supabase',
  // Tier 3: Design
  canva: 'canva',
  loom: 'loom',
  miro: 'miro',
  // Tier 4: Communication
  intercom: 'intercom',
  slack: 'slack',
  discord: 'discord',
  // Tier 5: Analytics
  datadog: 'datadog',
  mixpanel: 'mixpanel',
  amplitude: 'amplitude',
  // Tier 6: No-Code
  zapier: 'zapier',
  webflow: 'webflow',
  airtable: 'airtable',
  // Tier 7: AI/ML
  huggingface: 'huggingface',
  cohere: 'cohere',
  together: 'together',
  // Tier 8: Emerging
  manifest: 'manifest',
  posthog: 'posthog',
  segment: 'segment',
  brex: 'brex',
  rippling: 'rippling',
  carta: 'carta',
};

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

export async function fetchLeverJobs(
  companies?: string[],
  limit: number = 50
): Promise<StandardJob[]> {
  const boards = companies || Object.keys(LEVER_COMPANIES);
  const jobs: StandardJob[] = [];

  log('INFO', `[LEVER] Fetching jobs from ${boards.length} companies...`);

  for (const company of boards) {
    try {
      const leverCompany = (LEVER_COMPANIES as Record<string, string>)[company] || company;

      const response = await fetch(
        `${LEVER_API}/${leverCompany}/postings?limit=${limit}`
      );

      if (!response.ok) {
        log('WARN', `[LEVER] ${company} returned ${response.status}`);
        continue;
      }

      const data = (await response.json()) as any;
      const jobList = data || [];

      log('DEBUG', `[LEVER] ${company} has ${jobList.length} jobs`);

      for (const job of jobList) {
        if (
          !job.text.toLowerCase().includes('product') &&
          !job.text.toLowerCase().includes('pm') &&
          !job.text.toLowerCase().includes('manager') &&
          !job.text.toLowerCase().includes('strategy')
        ) {
          continue;
        }

        jobs.push(leverJobToStandardFormat(job, company));
      }
    } catch (error) {
      log('WARN', `[LEVER] Error fetching ${company}: ${error}`);
      continue;
    }
  }

  log('INFO', `[LEVER] Fetched ${jobs.length} jobs from Lever`);
  return jobs;
}

export function leverJobToStandardFormat(job: LeverJob, company: string): StandardJob {
  return {
    id: `lever-${job.id}`,
    title: job.text,
    company: company.charAt(0).toUpperCase() + company.slice(1),
    location: job.categories?.location || 'Remote',
    source: 'Lever',
    url: job.hostedUrl,
    description: job.descriptionPlain || job.text,
    fit_score: calculateFitScore(job),
    ats_score: 83,
    recruiter_score: 81,
    hm_score: 82,
    truthfulness_score: 95,
    sad_score: 81,
    status: 'discovered',
  };
}

function calculateFitScore(job: LeverJob): number {
  let score = 71;

  const title = job.text.toLowerCase();
  const level = job.categories?.level?.toLowerCase() || '';

  if (title.includes('senior')) score += 5;
  if (title.includes('ai') || title.includes('ml')) score += 8;
  if (title.includes('strategy')) score += 3;
  if (title.includes('founding')) score += 10;
  if (title.includes('early')) score += 5;

  if (level.includes('senior')) score += 3;
  if (level.includes('principal')) score += 8;

  if (job.categories?.location?.toLowerCase().includes('remote')) score += 3;
  if (job.categories?.location?.toLowerCase().includes('san francisco')) score += 2;

  return Math.min(score, 95);
}
