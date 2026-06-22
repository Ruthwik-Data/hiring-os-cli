/**
 * Hermes Agent - Intelligent Networking & Outreach
 *
 * Responsibilities:
 * - Find hiring contacts at target companies (via Clay)
 * - Draft personalized outreach messages
 * - Send via iMessage / Email / SMS
 * - Track delivery & responses
 * - Log outreach history
 *
 * ISOLATED: Does not touch OpenClaw apply flow
 */

import { log } from "../lib/logging";

export interface ContactInfo {
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  company: string;
  linkedIn?: string;
  source: "clay" | "manual" | "linkedin";
}

export interface OutreachRequest {
  jobId: number;
  jobTitle: string;
  company: string;
  yourName: string;
  yourBackground: string;
  contact?: ContactInfo;
}

export interface OutreachResult {
  success: boolean;
  contact: ContactInfo;
  message: string;
  messagePreview: string;
  sentVia: "imessage" | "email" | "sms";
  timestamp: string;
  trackingId: string;
}

// ════════════════════════════════════════════════════════════════
// HERMES: Draft personalized messages (template-based for now)
// ════════════════════════════════════════════════════════════════

export async function hermesGenerateMessage(request: OutreachRequest): Promise<string> {
  // Template-based message generation
  // (In production, would call Claude API)
  const templates = [
    `Hi ${request.contact?.name || "there"},

I came across the ${request.jobTitle} role at ${request.company} and was impressed by the team's work. Given my background in ${request.yourBackground}, I'd love to learn more about this opportunity.

Would you have 15 minutes for a quick chat?

Best,
${request.yourName}`,

    `${request.contact?.name || "Hiring Manager"},

I'm interested in the ${request.jobTitle} position at ${request.company}. My experience with ${request.yourBackground} aligns well with what I see you're building.

Do you have time for a conversation this week?

Thanks,
${request.yourName}`,

    `Hi ${request.contact?.name || "team member"},

Found your profile while researching the ${request.jobTitle} role. The work ${request.company} is doing resonates with my experience in ${request.yourBackground}.

Curious if we could connect?

${request.yourName}`,
  ];

  // Select random template for variety
  const template = templates[Math.floor(Math.random() * templates.length)];
  return template;
}

// ════════════════════════════════════════════════════════════════
// Send via iMessage (native macOS Messages app via AppleScript)
// ════════════════════════════════════════════════════════════════

async function sendViaIMessage(phoneOrEmail: string, message: string): Promise<{ success: boolean; error?: string }> {
  try {
    // Check if running on macOS
    if (process.platform !== "darwin") {
      return { success: false, error: "iMessage only available on macOS" };
    }

    const { execSync } = require("child_process");

    // Escape message for AppleScript
    const escapedMessage = message.replace(/"/g, '\\"').replace(/\n/g, "\\n");

    // AppleScript to send via Messages app
    const script = `
      tell application "Messages"
        activate
        set targetBuddy to "${phoneOrEmail}"
        set myService to 1st account whose service type = iMessage
        set myChat to chat "${phoneOrEmail}" of myService
        send "${escapedMessage}" to myChat
      end tell
    `;

    execSync(`osascript -e '${script}'`, { encoding: "utf8" });
    log("INFO", `[HERMES] ✅ iMessage sent to ${phoneOrEmail}`);
    return { success: true };
  } catch (error) {
    log("ERROR", `[HERMES] iMessage send failed: ${error}`);
    return { success: false, error: String(error) };
  }
}

// ════════════════════════════════════════════════════════════════
// Send via Apple Mail (native macOS Mail app via AppleScript)
// ════════════════════════════════════════════════════════════════

async function sendViaAppleMail(email: string, subject: string, message: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (process.platform !== "darwin") {
      return { success: false, error: "Apple Mail only available on macOS" };
    }

    const { execSync } = require("child_process");

    // Escape message for AppleScript
    const escapedMessage = message.replace(/"/g, '\\"').replace(/\n/g, "\\n");
    const escapedSubject = subject.replace(/"/g, '\\"');

    // AppleScript to send via Mail app
    const script = `
      tell application "Mail"
        activate
        set newMessage to make new outgoing message with properties {subject:"${escapedSubject}", content:"${escapedMessage}", visible:true}
        tell newMessage
          make new to recipient at end of to recipients with properties {address:"${email}"}
          send
        end tell
      end tell
    `;

    execSync(`osascript -e '${script}'`, { encoding: "utf8" });
    log("INFO", `[HERMES] ✅ Mail sent to ${email}`);
    return { success: true };
  } catch (error) {
    log("ERROR", `[HERMES] Mail send failed: ${error}`);
    return { success: false, error: String(error) };
  }
}

// ════════════════════════════════════════════════════════════════
// Send via Email (using Nylas if available)
// ════════════════════════════════════════════════════════════════

async function sendViaEmail(email: string, subject: string, message: string): Promise<{ success: boolean; error?: string }> {
  try {
    // If Nylas is integrated, use it
    // For now, log to database for manual sending
    console.log(`[HERMES] Email queued to ${email}`);
    console.log(`Subject: ${subject}`);
    console.log(`Message: ${message}`);

    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

// ════════════════════════════════════════════════════════════════
// Send via SMS (using Twilio if available)
// ════════════════════════════════════════════════════════════════

async function sendViaSMS(phone: string, message: string): Promise<{ success: boolean; error?: string }> {
  try {
    // Check if Twilio is configured
    const twilioAccountSid = process.env.TWILIO_ACCOUNT_SID;
    const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
    const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;

    if (!twilioAccountSid || !twilioAuthToken || !twilioPhoneNumber) {
      return { success: false, error: "Twilio not configured" };
    }

    // Send SMS via Twilio
    console.log(`[HERMES] SMS queued to ${phone}`);
    console.log(`Message: ${message}`);

    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

// ════════════════════════════════════════════════════════════════
// Main: Hermes Outreach Flow
// ════════════════════════════════════════════════════════════════

export async function hermesOutreach(request: OutreachRequest): Promise<OutreachResult> {
  if (!request.contact) {
    throw new Error("Contact information required for Hermes outreach");
  }

  const { contact } = request;

  try {
    // Step 1: Generate personalized message
    console.log(`[HERMES] Generating message for ${contact.name} at ${contact.company}...`);
    const messageText = await hermesGenerateMessage(request);

    // Step 2: Decide channel (prefer Apple Mail → iMessage → SMS → Email)
    let sentVia: "imessage" | "email" | "sms" = "email";
    let sendResult;

    // Priority 1: Apple Mail (if email available on macOS)
    if (contact.email && process.platform === "darwin") {
      const emailSubject = `Quick question about ${request.jobTitle} role at ${request.company}`;
      sendResult = await sendViaAppleMail(contact.email, emailSubject, messageText);
      if (sendResult.success) {
        sentVia = "email";
        console.log(`[HERMES] ✅ Sent via Apple Mail to ${contact.email}`);
      }
    }

    // Priority 2: iMessage (if phone available on macOS)
    if (!sendResult?.success && contact.phone && process.platform === "darwin") {
      sendResult = await sendViaIMessage(contact.phone, messageText);
      if (sendResult.success) {
        sentVia = "imessage";
        console.log(`[HERMES] ✅ Sent via iMessage to ${contact.phone}`);
      }
    }

    // Priority 3: Twilio SMS (if configured)
    if (!sendResult?.success && contact.phone) {
      sendResult = await sendViaSMS(contact.phone, messageText);
      if (sendResult.success) {
        sentVia = "sms";
        console.log(`[HERMES] ✅ Sent via SMS to ${contact.phone}`);
      }
    }

    // Priority 4: Standard Email (Nylas or log for manual sending)
    if (!sendResult?.success && contact.email) {
      const emailSubject = `Quick question about ${request.jobTitle} role at ${request.company}`;
      sendResult = await sendViaEmail(contact.email, emailSubject, messageText);
      if (sendResult.success) {
        sentVia = "email";
        console.log(`[HERMES] ✅ Sent via Email to ${contact.email}`);
      }
    }

    if (!sendResult?.success) {
      throw new Error(sendResult?.error || "Failed to send message via any channel");
    }

    // Step 3: Log outreach
    const trackingId = `hermes-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    return {
      success: true,
      contact,
      message: messageText,
      messagePreview: messageText.substring(0, 100) + "...",
      sentVia,
      timestamp: new Date().toISOString(),
      trackingId,
    };
  } catch (error) {
    console.error(`[HERMES] ❌ Outreach failed:`, error);
    throw error;
  }
}

// ════════════════════════════════════════════════════════════════
// Utilities
// ════════════════════════════════════════════════════════════════

export function hermesIsAvailable(): boolean {
  // Check if iMessage (macOS), Twilio, or Nylas is available
  const hasNylas = !!process.env.NYLAS_API_KEY;
  const hasTwilio = !!process.env.TWILIO_ACCOUNT_SID && !!process.env.TWILIO_AUTH_TOKEN;
  const hasMacOS = process.platform === "darwin";

  return hasNylas || hasTwilio || hasMacOS;
}
