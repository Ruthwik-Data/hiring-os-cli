import { Application, ApplicationTracker } from './application-tracker';
import { log } from '../lib/logging';

/**
 * Reporting Service
 * Generate reports, metrics, and analytics
 */

export class Reporter {
  constructor(private tracker: ApplicationTracker) {}

  generateSummary(days: number = 7) {
    const apps = this.tracker.getApplicationsInRange(days);
    const stats = this.tracker.getStats();

    const report = `
╔════════════════════════════════════════════════════════════╗
║                  APPLICATION SUMMARY                       ║
║                   Last ${days} Days                              ║
╚════════════════════════════════════════════════════════════╝

📊 STATISTICS
  Total Applications:    ${apps.length}
  Submitted:             ${apps.filter((a) => a.status === 'submitted').length}
  In Interview:          ${apps.filter((a) => a.status === 'interview').length}
  Offers:                ${apps.filter((a) => a.status === 'offer').length}
  Rejected:              ${apps.filter((a) => a.status === 'rejected').length}

📈 METRICS
  Success Rate:          ${stats.successRate}%
  Interview Rate:        ${apps.length > 0 ? Math.round((apps.filter((a) => a.status === 'interview').length / apps.length) * 100) : 0}%
  Offer Rate:            ${apps.length > 0 ? Math.round((apps.filter((a) => a.status === 'offer').length / apps.length) * 100) : 0}%

🏢 TOP COMPANIES
${apps.reduce((acc: Record<string, number>, a) => {
  acc[a.company] = (acc[a.company] || 0) + 1;
  return acc;
}, {})
  ? Object.entries(
      apps.reduce((acc: Record<string, number>, a) => {
        acc[a.company] = (acc[a.company] || 0) + 1;
        return acc;
      }, {})
    )
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([company, count]) => `  ${company.padEnd(20)} ${count} applications`)
    .join('\n')
  : '  No applications yet'}
`;

    return report;
  }

  generateMetrics() {
    const stats = this.tracker.getStats();
    const apps = this.tracker.getAllApplications();

    const avgDaysToResponse =
      apps.length > 0
        ? Math.round(
            apps.reduce((sum, a) => {
              const applied = new Date(a.appliedAt);
              const now = new Date();
              return sum + (now.getTime() - applied.getTime()) / (1000 * 60 * 60 * 24);
            }, 0) / apps.length
          )
        : 0;

    const report = `
╔════════════════════════════════════════════════════════════╗
║              PERFORMANCE METRICS                           ║
╚════════════════════════════════════════════════════════════╝

📊 CONVERSION FUNNEL
  Applications Submitted:  ${stats.total}
  Interviews Scheduled:    ${stats.interview} (${stats.total > 0 ? Math.round((stats.interview / stats.total) * 100) : 0}%)
  Offers Received:         ${stats.offer} (${stats.total > 0 ? Math.round((stats.offer / stats.total) * 100) : 0}%)
  Success Rate:            ${stats.successRate}%

⏱️  TIMING
  Average Days to Response: ${avgDaysToResponse}
  Total Applications:       ${stats.total}
  Applications per Day:     ${stats.total > 0 ? (stats.total / 7).toFixed(1) : 0}

🎯 QUALITY
  Rejection Rate:          ${stats.total > 0 ? Math.round((stats.rejected / stats.total) * 100) : 0}%
  Success Rate:            ${stats.successRate}%
`;

    return report;
  }

  generatePipelineReport() {
    const stats = this.tracker.getStats();

    const report = `
╔════════════════════════════════════════════════════════════╗
║              PIPELINE ANALYTICS                            ║
╚════════════════════════════════════════════════════════════╝

📊 STAGE BREAKDOWN
  Submitted:  ${stats.submitted.toString().padEnd(3)} (${stats.total > 0 ? Math.round((stats.submitted / stats.total) * 100) : 0}%)
  Interview:  ${stats.interview.toString().padEnd(3)} (${stats.total > 0 ? Math.round((stats.interview / stats.total) * 100) : 0}%)
  Offer:      ${stats.offer.toString().padEnd(3)} (${stats.total > 0 ? Math.round((stats.offer / stats.total) * 100) : 0}%)
  Rejected:   ${stats.rejected.toString().padEnd(3)} (${stats.total > 0 ? Math.round((stats.rejected / stats.total) * 100) : 0}%)

🎯 HEALTH
  Total Pipeline:  ${stats.total} applications
  Active:          ${stats.submitted} waiting for response
  Successful:      ${stats.offer} offers
  Status:          ${stats.total === 0 ? '🔴 No activity' : stats.offer > 0 ? '🟢 Healthy' : '🟡 Building'}
`;

    return report;
  }
}
