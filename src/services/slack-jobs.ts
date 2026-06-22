import { log } from "../lib/logging";

/**
 * Slack Job Discovery
 * Fetch job postings from Slack channels (e.g., Lenny's community #jobs channel)
 */

export interface SlackJob {
  id: string;
  title: string;
  company: string;
  location?: string;
  description: string;
  postedAt: string;
  url?: string;
  source: string;
  channel: string;
  userId?: string;
}

interface SlackMessage {
  ts: string;
  text: string;
  user?: string;
  thread_ts?: string;
  parent_user_id?: string;
}

interface SlackChannel {
  id: string;
  name: string;
}

const SLACK_API_BASE = "https://slack.com/api";
const FETCH_TIMEOUT_MS = 10000;

// Job keywords to identify postings
const JOB_KEYWORDS = [
  "hiring",
  "job opening",
  "position available",
  "we are hiring",
  "looking for",
  "seeking",
  "recruiting",
  "now hiring",
  "applications welcome",
  "apply here",
  "interested?",
  "pm",
  "product manager",
  "product strategy",
];

/**
 * Parse job details from a Slack message
 * Extracts title, company, location from message text
 */
function parseJobFromMessage(text: string): {
  title?: string;
  company?: string;
  location?: string;
} {
  const lines = text.split("\n");
  let title = "";
  let company = "";
  let location = "";

  for (const line of lines) {
    const lower = line.toLowerCase();

    // Look for company name (usually in first line or after "at", "from", "@")
    if (!company) {
      const atMatch = line.match(/at\s+([^,\n]+)/i);
      const fromMatch = line.match(/from\s+([^,\n]+)/i);
      const atSignMatch = line.match(/@\s*([^,\n]+)/);

      if (atMatch) company = atMatch[1].trim();
      else if (fromMatch) company = fromMatch[1].trim();
      else if (atSignMatch) company = atSignMatch[1].trim();
    }

    // Look for location (usually after "in", "location", "based")
    if (!location) {
      const inMatch = line.match(/\bin\s+([^,\n]+)/i);
      const locMatch = line.match(/location[:\s]+([^,\n]+)/i);
      const basedMatch = line.match(/based\s+(?:in|@)\s+([^,\n]+)/i);

      if (inMatch) location = inMatch[1].trim();
      else if (locMatch) location = locMatch[1].trim();
      else if (basedMatch) location = basedMatch[1].trim();
    }

    // Look for job title (usually in first line or after role, position)
    if (!title && line.length > 5 && line.length < 100) {
      // First non-empty line is usually the title
      if (!title && !line.includes("http") && !line.includes("@")) {
        title = line.trim().replace(/^#+\s*/, "").slice(0, 80);
      }
    }
  }

  return {
    title: title || "Job Opening",
    company: company || "Unknown",
    location: location || "Remote",
  };
}

/**
 * Check if message contains job posting keywords
 */
function isJobPosting(text: string): boolean {
  const lower = text.toLowerCase();
  return JOB_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Fetch thread replies from a Slack message
 */
export async function fetchSlackThreadMessages(
  channelId: string,
  threadTs: string,
  slackBotToken: string,
  limit: number = 100
): Promise<SlackMessage[]> {
  try {
    const url = new URL(`${SLACK_API_BASE}/conversations.replies`);
    url.searchParams.set("channel", channelId);
    url.searchParams.set("ts", threadTs);
    url.searchParams.set("limit", limit.toString());

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${slackBotToken}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      log("WARN", `[SLACK] Thread ${threadTs} error: ${response.status}`);
      return [];
    }

    const data = (await response.json()) as any;

    if (!data.ok) {
      log("WARN", `[SLACK] Thread API error: ${data.error}`);
      return [];
    }

    return (data.messages || []) as SlackMessage[];
  } catch (error) {
    log("ERROR", `[SLACK] Thread fetch failed: ${error}`);
    return [];
  }
}

/**
 * Fetch messages from a Slack channel (including thread starters)
 */
export async function fetchSlackChannelMessages(
  channelId: string,
  slackBotToken: string,
  limit: number = 100,
  hoursBack: number = 24
): Promise<SlackMessage[]> {
  const oldestTimestamp = Math.floor(Date.now() / 1000) - hoursBack * 3600;

  try {
    const response = await fetch(`${SLACK_API_BASE}/conversations.history`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${slackBotToken}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    // Construct URL with query params
    const url = new URL(`${SLACK_API_BASE}/conversations.history`);
    url.searchParams.set("channel", channelId);
    url.searchParams.set("limit", limit.toString());
    url.searchParams.set("oldest", oldestTimestamp.toString());

    const urlResponse = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${slackBotToken}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!urlResponse.ok) {
      const errorText = await urlResponse.text();
      log("WARN", `[SLACK] Channel ${channelId} error: ${urlResponse.status} ${errorText}`);
      return [];
    }

    const data = (await urlResponse.json()) as any;

    if (!data.ok) {
      log("WARN", `[SLACK] API error for ${channelId}: ${data.error}`);
      return [];
    }

    return (data.messages || []) as SlackMessage[];
  } catch (error) {
    log("ERROR", `[SLACK] Fetch failed for ${channelId}: ${error}`);
    return [];
  }
}

/**
 * Fetch jobs from Slack channels (including threads)
 */
export async function fetchSlackJobs(
  slackBotToken: string,
  channelIds: string[],
  channelNames: Record<string, string> = {},
  limit: number = 50,
  hoursBack: number = 24,
  includeThreads: boolean = true
): Promise<SlackJob[]> {
  if (!slackBotToken) {
    log("WARN", "[SLACK] No bot token provided");
    return [];
  }

  if (!channelIds || channelIds.length === 0) {
    log("WARN", "[SLACK] No channels configured");
    return [];
  }

  const jobs: SlackJob[] = [];

  for (const channelId of channelIds) {
    try {
      log("DEBUG", `[SLACK] Fetching jobs from channel ${channelId}${includeThreads ? " (including threads)" : ""}...`);

      const messages = await fetchSlackChannelMessages(
        channelId,
        slackBotToken,
        limit,
        hoursBack
      );

      if (messages.length === 0) {
        log("DEBUG", `[SLACK] No messages in ${channelId}`);
        continue;
      }

      // Collect all messages (channel + threads)
      let allMessages: SlackMessage[] = [...messages];

      // Optionally fetch thread replies
      if (includeThreads) {
        for (const msg of messages) {
          if (msg.thread_ts && msg.thread_ts === msg.ts) {
            // This is a thread starter, fetch replies
            try {
              const threadReplies = await fetchSlackThreadMessages(
                channelId,
                msg.thread_ts,
                slackBotToken,
                limit
              );
              allMessages.push(...threadReplies);
            } catch (error) {
              log("DEBUG", `[SLACK] Could not fetch thread ${msg.thread_ts}: ${error}`);
            }
          }
        }
      }

      // Filter for job postings
      const jobMessages = allMessages.filter((m) => isJobPosting(m.text || ""));

      if (jobMessages.length === 0) {
        log("DEBUG", `[SLACK] No job postings in ${channelId}`);
        continue;
      }

      // Parse each job posting
      for (const msg of jobMessages) {
        try {
          const parsed = parseJobFromMessage(msg.text || "");
          const timestamp = parseFloat(msg.ts || "0");
          const postedAt = new Date(timestamp * 1000).toISOString();

          jobs.push({
            id: `slack-${channelId}-${msg.ts}`,
            title: parsed.title || "Job Opening",
            company: parsed.company || "Hiring Company",
            location: parsed.location || "Remote",
            description: msg.text?.slice(0, 500) || "",
            postedAt,
            url: `https://slack.com/archives/${channelId}/p${msg.ts?.replace(".", "")}`,
            source: "Slack",
            channel: channelNames[channelId] || channelId,
            userId: msg.user,
          });
        } catch (error) {
          log("WARN", `[SLACK] Failed to parse message in ${channelId}: ${error}`);
          continue;
        }
      }

      log("INFO", `[SLACK] Fetched ${jobMessages.length} job postings from ${channelId}`);
    } catch (error) {
      log("ERROR", `[SLACK] Error processing channel ${channelId}: ${error}`);
      continue;
    }
  }

  return jobs;
}

/**
 * Convert Slack job to standard format
 */
export function slackJobToStandardFormat(job: SlackJob): Record<string, any> {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    source: "Slack",
    url: job.url,
    description: job.description,
    postedAt: job.postedAt,
    channel: job.channel,
    // Default scores (will be replaced by ranking)
    fit_score: 80,
    ats_score: 85,
    recruiter_score: 82,
    hm_score: 83,
    truthfulness_score: 88,
    sad_score: 81,
    status: "discovered",
  };
}

/**
 * Get Slack channel ID from name
 * Requires bot token with channel listing permissions
 */
export async function getSlackChannelId(
  channelName: string,
  slackBotToken: string
): Promise<string | null> {
  try {
    const url = new URL(`${SLACK_API_BASE}/conversations.list`);
    url.searchParams.set("types", "public_channel,private_channel");
    url.searchParams.set("limit", "100");

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${slackBotToken}`,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const data = (await response.json()) as any;

    if (!data.ok) {
      log("WARN", `[SLACK] Failed to list channels: ${data.error}`);
      return null;
    }

    const channel = (data.channels || []).find(
      (c: any) => c.name === channelName
    );

    return channel?.id || null;
  } catch (error) {
    log("ERROR", `[SLACK] Failed to get channel ID for ${channelName}: ${error}`);
    return null;
  }
}
