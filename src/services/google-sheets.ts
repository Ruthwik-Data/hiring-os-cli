/**
 * Google Sheets: append job rows with Key. Uses sheets-store.
 * Env: GOOGLE_SHEETS_ID, GOOGLE_SERVICE_ACCOUNT_JSON or GOOGLE_SERVICE_ACCOUNT_FILE.
 */

import { appendRow, ensureHeader, TAB_JOBS, HEADERS } from './sheets-store';

export type JobResult = { title: string; company: string; location: string; source: string; postedAt: string; url: string; snippet?: string; visa_status?: string; visa_reason?: string };
export type AppendMeta = { requestedBy?: string; runAt?: string };

/**
 * Append job rows to the Jobs tab. Dedupe within the current call by URL.
 * Columns match the 16-column schema the PM Jobs dashboard expects:
 * A=Timestamp, B=Title, C=Company, D=Location, E=CreatedDate, F=Source, G=URL, H=Snippet,
 * I=Status, J=Notes, K=ResumeUsed, L=FollowUpDate, M=LastUpdated, N=MatchedQuery,
 * O=VisaStatus, P=VisaReason
 */
export async function appendJobs(
    results: JobResult[],
    meta?: AppendMeta
): Promise<{ appended: number; error?: string }> {
    try {
        await ensureHeader(TAB_JOBS, HEADERS[TAB_JOBS]);
    } catch (e) {
        return { appended: 0, error: (e instanceof Error ? e.message : String(e)) };
    }

    const now = new Date().toISOString();
    const seenUrls = new Set<string>();
    let appended = 0;

    for (const j of results) {
        const urlKey = j.url.trim().toLowerCase();
        if (seenUrls.has(urlKey)) continue;
        seenUrls.add(urlKey);
        const row: (string | number)[] = [
            now,                        // A: Timestamp
            j.title,                    // B: Title
            j.company,                  // C: Company
            j.location,                 // D: Location
            j.postedAt,                 // E: CreatedDate (dashboard reads as created_date)
            j.source,                   // F: Source
            j.url,                      // G: URL
            j.snippet ?? '',            // H: Snippet
            'New',                      // I: Status
            '',                         // J: Notes
            '',                         // K: ResumeUsed
            '',                         // L: FollowUpDate
            now,                        // M: LastUpdated
            '',                         // N: MatchedQuery
            j.visa_status ?? 'unknown', // O: VisaStatus
            j.visa_reason ?? '',        // P: VisaReason
        ];
        try {
            await appendRow(TAB_JOBS, row);
            appended++;
        } catch (e) {
            return { appended, error: e instanceof Error ? e.message : String(e) };
        }
    }
    return { appended };
}
