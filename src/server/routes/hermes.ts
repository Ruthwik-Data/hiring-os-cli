import { Hono } from "hono";
import { log } from "../../lib/logging";
import { hermesOutreach, hermesIsAvailable } from "../../agents/hermes";

const app = new Hono();

// ════════════════════════════════════════════════════════════════
// POST /api/hermes/outreach - Trigger Hermes networking
// ════════════════════════════════════════════════════════════════

app.post("/api/hermes/outreach", async (c) => {
  try {
    const body = await c.req.json();
    const { jobId, jobTitle, company, yourName, yourBackground, contact } = body;

    if (!jobId || !jobTitle || !company || !contact?.email) {
      return c.json(
        {
          ok: false,
          error: "Missing required fields: jobId, jobTitle, company, contact.email",
        },
        400
      );
    }

    // Check if Hermes is available (iMessage, Twilio, or Nylas)
    if (!hermesIsAvailable()) {
      return c.json(
        {
          ok: false,
          error: "Hermes not configured. Set up iMessage (macOS), Twilio, or Nylas.",
        },
        503
      );
    }

    // Trigger Hermes
    log("INFO", `[HERMES] Outreach triggered for ${contact.name} at ${company}`);

    const result = await hermesOutreach({
      jobId,
      jobTitle,
      company,
      yourName: yourName || "Ruthvik",
      yourBackground: yourBackground || "AI Product Manager with 3+ years experience",
      contact,
    });

    log("INFO", `[HERMES] ✅ Message sent via ${result.sentVia} to ${contact.name}`);

    return c.json({
      ok: true,
      trackingId: result.trackingId,
      contact: result.contact,
      sentVia: result.sentVia,
      timestamp: result.timestamp,
      preview: result.messagePreview,
    });
  } catch (error) {
    log("ERROR", `[HERMES] Outreach failed: ${error}`);
    return c.json(
      {
        ok: false,
        error: String(error),
      },
      500
    );
  }
});

// ════════════════════════════════════════════════════════════════
// GET /api/hermes/status - Check if Hermes is available
// ════════════════════════════════════════════════════════════════

app.get("/api/hermes/status", (c) => {
  const available = hermesIsAvailable();

  return c.json({
    ok: true,
    available,
    message: available
      ? "Hermes is ready for outreach"
      : "Hermes not configured. Set up iMessage (macOS), Twilio, or Nylas.",
    channels: {
      imessage: process.platform === "darwin",
      twilio: !!process.env.TWILIO_ACCOUNT_SID,
      nylas: !!process.env.NYLAS_API_KEY,
    },
  });
});

export default app;
