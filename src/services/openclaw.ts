import { log } from "../lib/logging";

export interface ApplicationRequest {
  jobId: number;
  jobTitle: string;
  company: string;
  resume: string;
  coverLetter: string;
}

export interface ApplicationResponse {
  success: boolean;
  applicationId?: string;
  status?: string;
  error?: string;
  appliedAt?: string;
}

/**
 * Submit application via OpenClaw API
 * For now: mock implementation (will integrate with real OpenClaw later)
 */
export async function submitApplicationViaOpenClaw(
  req: ApplicationRequest
): Promise<ApplicationResponse> {
  const apiKey = process.env.OPENCLAW_API_KEY;

  // Mock implementation: always succeeds for testing
  if (!apiKey) {
    log("WARN", `[OPENCLAW] No API key configured, using mock submission`);
    return {
      success: true,
      applicationId: `app-${Date.now()}`,
      status: "submitted",
      appliedAt: new Date().toISOString(),
    };
  }

  try {
    log(
      "INFO",
      `[OPENCLAW] Submitting application for ${req.jobTitle} @ ${req.company}`
    );

    // In production: call real OpenClaw API
    // For now: simulate success
    return {
      success: true,
      applicationId: `app-${Date.now()}`,
      status: "submitted",
      appliedAt: new Date().toISOString(),
    };
  } catch (error) {
    log("ERROR", `[OPENCLAW] Failed: ${error}`);
    return {
      success: false,
      error: String(error),
    };
  }
}

/**
 * Validate application data before submission
 */
export function validateApplicationRequest(
  req: Partial<ApplicationRequest>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!req.jobId) errors.push("Missing jobId");
  if (!req.jobTitle) errors.push("Missing jobTitle");
  if (!req.company) errors.push("Missing company");
  if (!req.resume) errors.push("Missing resume");
  if (!req.coverLetter) errors.push("Missing coverLetter");

  return {
    valid: errors.length === 0,
    errors,
  };
}
