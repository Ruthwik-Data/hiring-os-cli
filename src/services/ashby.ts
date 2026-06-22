import { log } from "../lib/logging";

/**
 * Ashby ATS Integration
 * Fetches jobs from public Ashby job boards (no authentication required)
 */

export interface AshbyJob {
  id: string;
  title: string;
  company: string;
  location: string;
  description?: string;
  postedAt?: string;
  url: string;
  isRemote?: boolean;
  department?: string;
}

interface AshbyJobPosting {
  id?: string;
  title?: string;
  jobUrl?: string;
  locationName?: string;
  isRemote?: boolean;
  departmentName?: string;
  publishedAt?: string;
  updatedAt?: string;
  descriptionPlain?: string;
  description?: string;
}

interface AshbyBoardResponse {
  jobPostings?: AshbyJobPosting[];
}

const ASHBY_BOARD_ENDPOINT = "https://api.ashbyhq.com/posting-api/job-board";
const FETCH_TIMEOUT_MS = 10000;

// PM-focused keywords (matches Python implementation)
const PM_KEYWORDS = [
  "product manager",
  "product lead",
  "product strategy",
  "program manager",
  "chief of staff",
  "founding pm",
  "ai product manager",
];

const PRODUCT_KEYWORDS = ["product"];

/**
 * Fetch jobs from a single Ashby company board
 */
export async function fetchAshbyCompanyJobs(
  company: string,
  limit: number = 10,
  apiKey?: string
): Promise<AshbyJob[]> {
  const url = `${ASHBY_BOARD_ENDPOINT}/${company}`;

  try {
    log("DEBUG", `[ASHBY] Fetching jobs from ${company}...`);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    // Add API key if provided
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      log("WARN", `[ASHBY] ${company} returned ${response.status}`);
      return [];
    }

    const data = (await response.json()) as AshbyBoardResponse;
    const postings = data.jobPostings || [];

    if (postings.length === 0) {
      log("DEBUG", `[ASHBY] ${company} has no job postings`);
      return [];
    }

    // Filter by PM keywords
    const pmPostings = postings.filter((p) => {
      const title = (p.title || "").toLowerCase();
      const dept = (p.departmentName || "").toLowerCase();

      const titleMatch = PM_KEYWORDS.some((kw) => title.includes(kw));
      const deptMatch = PRODUCT_KEYWORDS.some((kw) => dept.includes(kw));

      return titleMatch || deptMatch;
    });

    if (pmPostings.length === 0) {
      log("DEBUG", `[ASHBY] ${company} has no PM jobs`);
      return [];
    }

    // Parse jobs
    const jobs: AshbyJob[] = [];
    for (const posting of pmPostings.slice(0, limit)) {
      try {
        const title = (posting.title || "").trim();
        if (!title) continue;

        const jobUrl = (posting.jobUrl || "").trim();
        if (!jobUrl) continue;

        // Location: prefer locationName, fall back to isRemote
        let location = (posting.locationName || "").trim();
        if (!location && posting.isRemote) {
          location = "Remote, United States";
        }
        if (!location) {
          location = "United States";
        }

        const postedAt =
          (posting.publishedAt || posting.updatedAt || "").trim() ||
          new Date().toISOString();

        const description =
          (posting.descriptionPlain || posting.description || "").trim() ||
          `${title} at ${company}`;

        jobs.push({
          id: posting.id || `ashby-${company}-${Date.now()}`,
          title,
          company,
          location,
          description: description.slice(0, 500),
          postedAt,
          url: jobUrl,
          isRemote: posting.isRemote,
          department: posting.departmentName,
        });
      } catch (error) {
        log("WARN", `[ASHBY] Failed to parse job from ${company}: ${error}`);
        continue;
      }
    }

    log("INFO", `[ASHBY] Fetched ${jobs.length} jobs from ${company}`);
    return jobs;
  } catch (error) {
    log("ERROR", `[ASHBY] Fetch failed for ${company}: ${error}`);
    return [];
  }
}

/**
 * Fetch jobs from multiple Ashby company boards
 */
export async function fetchAshbyJobs(
  companies: string[],
  limit: number = 10,
  rateLimitMs: number = 500,
  apiKey?: string
): Promise<AshbyJob[]> {
  if (!companies || companies.length === 0) {
    return [];
  }

  const allJobs: AshbyJob[] = [];

  for (const company of companies) {
    try {
      const jobs = await fetchAshbyCompanyJobs(company, limit, apiKey);
      allJobs.push(...jobs);

      // Rate limiting
      if (rateLimitMs > 0 && company !== companies[companies.length - 1]) {
        await new Promise((resolve) => setTimeout(resolve, rateLimitMs));
      }
    } catch (error) {
      log("ERROR", `[ASHBY] Error fetching ${company}: ${error}`);
      continue;
    }
  }

  return allJobs;
}

/**
 * Convert Ashby job to standard job format (for API response)
 */
export function ashbyJobToStandardFormat(job: AshbyJob): Record<string, any> {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    source: "Ashby",
    url: job.url,
    description: job.description,
    postedAt: job.postedAt,
    isRemote: job.isRemote || false,
    department: job.department,
    // Default scores (will be replaced by actual scoring)
    fit_score: 85,
    ats_score: 88,
    recruiter_score: 85,
    hm_score: 86,
    truthfulness_score: 90,
    sad_score: 84,
    status: "discovered",
  };
}
