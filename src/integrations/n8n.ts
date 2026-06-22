/**
 * n8n integration hook (stub).
 * Emit job search events for future n8n webhook wiring.
 * No webhook called yet.
 */

export interface JobSearchEvent {
    senderId: string;
    query: string;
    jobCount: number;
    timestamp: number;
}

export function emitJobSearchEvent(event: JobSearchEvent): void {
    // Stub: no n8n webhook yet. Can later POST to n8n webhook URL.
    if (process.env.N8N_JOB_SEARCH_WEBHOOK_URL) {
        fetch(process.env.N8N_JOB_SEARCH_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(event),
        }).catch(() => {});
    }
}
