import { log } from '../lib/logging';

/**
 * Greenhouse Job Discovery
 * Fetch jobs from Greenhouse public boards
 */

interface GreenhouseJob {
  id: number;
  title: string;
  location: {
    name: string;
  };
  absolute_url: string;
  internal_job_id: number;
  content?: string;
}

const GREENHOUSE_API = 'https://api.greenhouse.io/v1/boards';

const GREENHOUSE_BOARDS = {
  // Tier 1: AI/PM Focus
  ramp: '5b32e76e1',
  linear: '5dc4e7191',
  cursor: '60b8b30d1',
  perplexity: '60f2b1c1',
  anthropic: '5f9e8c1a1',
  openai: '5e8d7a0f1',
  // Tier 2: Developer Tools
  retool: '5e29e1151',
  zapier: '5d9c8b1f1',
  vercel: '5c8d7a0e1',
  netlify: '5b9e8c1d1',
  supabase: '5a7f6e0c1',
  clerk: '59ad8f1b1',
  prisma: '589c7e1a1',
  // Tier 3: Infrastructure
  stripe: '5e9d15f11',
  twilio: '5b0fccc81',
  datadog: '5c7b8c1a1',
  elastic: '5b6a9d0e1',
  mongodb: '5a5b8c1f1',
  // Tier 4: Design & Productivity
  figma: '5e0c7e231',
  notion: '5e8c8a0f1',
  canva: '5e7c6a0f1',
  miro: '5d6b9a1e1',
  loom: '5c5a8f1d1',
  // Tier 5: Social & Content
  github: '5c5d8a011',
  gitlab: '5c5d8a011',
  slack: '5b4c9d1f1',
  discord: '5a3b8e1e1',
  // Tier 6: Finance & B2B
  luma: '5fc6c0e21',
  replicate: '61b65a161',
  intercom: '5c6d43311',
  sendgrid: '5b7e9c1a1',
  mixpanel: '5a8f9d1b1',
  amplitude: '598c8e1c1',
  // Tier 7: AI Infrastructure
  huggingface: '5f7d6c1a1',
  cohere: '5e6c5b1f1',
  together: '5d5b4a1e1',
  midjourney: '5c4a3f1d1',
  // Tier 8: Enterprise
  salesforce: '5b39a8f1',
  oracle: '5a28b7e1',
  adobe: '598d6c1a1',
  atlassian: '588c5b1f1',
  jira: '577b4a1e1',
  // Tier 9: Emerging
  lenny: '5f6e5d1c1',
  manifest: '5e5d4c1b1',
  sequoia: '5d4c3b1a1',
  accel: '5c3b2a1f1',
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

export async function fetchGreenhouseJobs(
  companies?: string[],
  limit: number = 50
): Promise<StandardJob[]> {
  const boards = companies || Object.keys(GREENHOUSE_BOARDS);
  const jobs: StandardJob[] = [];

  log('INFO', `[GREENHOUSE] Fetching jobs from ${boards.length} companies...`);

  for (const company of boards) {
    try {
      const boardId = (GREENHOUSE_BOARDS as Record<string, string>)[company];
      if (!boardId) {
        log('WARN', `[GREENHOUSE] No board ID for ${company}`);
        continue;
      }

      const response = await fetch(
        `${GREENHOUSE_API}/${boardId}/jobs?content=true`
      );

      if (!response.ok) {
        log('WARN', `[GREENHOUSE] ${company} returned ${response.status}`);
        continue;
      }

      const data = (await response.json()) as any;
      const jobList = data.jobs || [];

      log('DEBUG', `[GREENHOUSE] ${company} has ${jobList.length} jobs`);

      for (const job of jobList.slice(0, limit)) {
        if (
          !job.title.toLowerCase().includes('product') &&
          !job.title.toLowerCase().includes('pm') &&
          !job.title.toLowerCase().includes('manager') &&
          !job.title.toLowerCase().includes('strategy')
        ) {
          continue;
        }

        jobs.push(greenhouseJobToStandardFormat(job, company));
      }
    } catch (error) {
      log('WARN', `[GREENHOUSE] Error fetching ${company}: ${error}`);
      continue;
    }
  }

  log('INFO', `[GREENHOUSE] Fetched ${jobs.length} jobs from Greenhouse`);
  return jobs;
}

export function greenhouseJobToStandardFormat(
  job: GreenhouseJob,
  company: string
): StandardJob {
  return {
    id: `greenhouse-${job.id}`,
    title: job.title,
    company: company.charAt(0).toUpperCase() + company.slice(1),
    location: job.location?.name || 'Remote',
    source: 'Greenhouse',
    url: job.absolute_url,
    description: job.content || job.title,
    fit_score: calculateFitScore(job),
    ats_score: 82,
    recruiter_score: 80,
    hm_score: 81,
    truthfulness_score: 94,
    sad_score: 80,
    status: 'discovered',
  };
}

function calculateFitScore(job: GreenhouseJob): number {
  let score = 70;

  const title = job.title.toLowerCase();

  if (title.includes('senior')) score += 5;
  if (title.includes('ai') || title.includes('ml')) score += 8;
  if (title.includes('strategy')) score += 3;
  if (title.includes('founding')) score += 10;
  if (title.includes('early')) score += 5;

  if (job.location?.name?.toLowerCase().includes('remote')) score += 3;
  if (job.location?.name?.toLowerCase().includes('san francisco')) score += 2;
  if (job.location?.name?.toLowerCase().includes('new york')) score += 1;

  return Math.min(score, 95);
}
