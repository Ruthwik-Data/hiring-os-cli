import fs from 'fs';
import path from 'path';
import { log } from '../lib/logging';

/**
 * Application Tracker
 * Track all applications, their status, and outcomes
 */

export interface Application {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  appliedAt: string;
  status: 'submitted' | 'rejected' | 'interview' | 'offer' | 'withdrawn';
  resumeUsed: string;
  coverLetterUsed: string;
  notes?: string;
}

const TRACKER_FILE = path.join(process.env.HOME || '', '.hiring-os-applications.json');

export class ApplicationTracker {
  private applications: Application[] = [];

  constructor() {
    this.load();
  }

  private load() {
    try {
      if (fs.existsSync(TRACKER_FILE)) {
        this.applications = JSON.parse(fs.readFileSync(TRACKER_FILE, 'utf-8'));
      }
    } catch (error) {
      log('WARN', `[TRACKER] Failed to load applications: ${error}`);
      this.applications = [];
    }
  }

  private save() {
    try {
      fs.writeFileSync(TRACKER_FILE, JSON.stringify(this.applications, null, 2));
    } catch (error) {
      log('ERROR', `[TRACKER] Failed to save applications: ${error}`);
    }
  }

  // Add new application
  addApplication(app: Application) {
    this.applications.push(app);
    this.save();
    log('INFO', `[TRACKER] Application added: ${app.jobTitle} @ ${app.company}`);
  }

  // Get all applications
  getAllApplications(): Application[] {
    return this.applications;
  }

  // Get application by ID
  getApplication(id: string): Application | undefined {
    return this.applications.find((a) => a.id === id);
  }

  // Get applications for a company
  getCompanyApplications(company: string): Application[] {
    return this.applications.filter((a) => a.company.toLowerCase() === company.toLowerCase());
  }

  // Update application status
  updateStatus(id: string, status: Application['status'], notes?: string) {
    const app = this.applications.find((a) => a.id === id);
    if (app) {
      app.status = status;
      if (notes) app.notes = notes;
      this.save();
      log('INFO', `[TRACKER] Updated ${id} to ${status}`);
      return true;
    }
    return false;
  }

  // Get statistics
  getStats() {
    return {
      total: this.applications.length,
      submitted: this.applications.filter((a) => a.status === 'submitted').length,
      rejected: this.applications.filter((a) => a.status === 'rejected').length,
      interview: this.applications.filter((a) => a.status === 'interview').length,
      offer: this.applications.filter((a) => a.status === 'offer').length,
      successRate: this.applications.length > 0
        ? Math.round(
            ((this.applications.filter((a) => a.status !== 'rejected').length /
              this.applications.length) *
              100)
          )
        : 0,
    };
  }

  // Get applications by date range
  getApplicationsInRange(days: number): Application[] {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    return this.applications.filter((a) => new Date(a.appliedAt) >= cutoff);
  }

  // Export to CSV
  exportToCSV(): string {
    const headers = ['ID', 'Job Title', 'Company', 'Applied At', 'Status', 'Notes'];
    const rows = this.applications.map((a) => [
      a.id,
      a.jobTitle,
      a.company,
      a.appliedAt,
      a.status,
      a.notes || '',
    ]);

    const csv = [headers, ...rows].map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\n');
    return csv;
  }

  // Export to JSON
  exportToJSON(): string {
    return JSON.stringify(this.applications, null, 2);
  }
}

export const tracker = new ApplicationTracker();
