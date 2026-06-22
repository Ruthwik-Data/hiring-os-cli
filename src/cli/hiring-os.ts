#!/usr/bin/env node

/**
 * Hiring OS CLI v2 - Complete Job Application Workflow
 *
 * Orchestrates:
 * - Job discovery (Slack, Ashby, Greenhouse, etc.)
 * - Job scoring and ranking
 * - Application submission (OpenClaw)
 * - Networking/outreach (Hermes)
 * - Pipeline management
 * - Application tracking
 * - Agent coordination
 */

import readline from 'readline';
import fs from 'fs';
import path from 'path';
import { orchestrator } from '../services/agent-orchestrator';
import { generateFullResume, previewResume } from '../services/aakash';
import { tracker } from '../services/application-tracker';
import { analyzer } from '../services/job-analyzer';
import { Reporter } from '../services/reporting';
import { calendar } from '../services/calendar-integration';

const API_BASE = 'http://localhost:3777';
const CONFIG_FILE = path.join(process.env.HOME || '', '.hiring-os-config.json');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  url: string;
  fit_score: number;
  ats_score: number;
  recruiter_score: number;
  hm_score: number;
  truthfulness_score: number;
  sad_score: number;
  status: string;
}

interface Application {
  id: string;
  jobId: string;
  title?: string;
  jobTitle?: string;
  company: string;
  status: string;
  appliedAt: string;
  resumeVersion?: string;
  fitScore?: number;
  resumeUsed?: string;
  coverLetterUsed?: string;
  notes?: string;
}

// ════════════════════════════════════════════════════════════════
// UTILITIES
// ════════════════════════════════════════════════════════════════

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      resolve(answer);
    });
  });
}

function log(level: string, msg: string) {
  const timestamp = new Date().toISOString().slice(11, 19);
  console.log(`[${timestamp}] ${level.padEnd(6)} ${msg}`);
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    }
  } catch (e) {
    log('WARN', 'Config file corrupted, using defaults');
  }
  return {
    defaultResume: 'resume_base.md',
    autoNetwork: false,
    qualityThreshold: 80,
    maxJobsPerRun: 10,
  };
}

function saveConfig(config: any) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  log('INFO', 'Config saved');
}

// ════════════════════════════════════════════════════════════════
// JOBS COMMANDS
// ════════════════════════════════════════════════════════════════

async function jobsDiscover() {
  log('INFO', 'Discovering jobs from all sources...');
  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    if (!data.ok) {
      log('ERROR', `Failed to fetch jobs: ${data.error}`);
      return;
    }

    console.log(`\n📊 Discovered ${data.count} quality jobs from ${data.source || 'multiple sources'}\n`);

    data.items.forEach((job: Job, i: number) => {
      const avgScore = Math.round(
        (job.fit_score + job.ats_score + job.recruiter_score + job.hm_score) / 4
      );
      console.log(`${i + 1}. ${job.title} @ ${job.company}`);
      console.log(`   📍 ${job.location} | Score: ${avgScore}% | Fit: ${job.fit_score}%`);
      console.log(`   Source: ${job.source} | Status: ${job.status}`);
      console.log();
    });
  } catch (error) {
    log('ERROR', `Discovery failed: ${error}`);
  }
}

async function jobsList() {
  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    if (!data.items) {
      console.log('No jobs available');
      return;
    }

    console.log('\n┌─────┬──────────────────────────┬──────────┬────────┬──────────┐');
    console.log('│ ID  │ Job Title                │ Company  │ Fit %  │ ATS %    │');
    console.log('├─────┼──────────────────────────┼──────────┼────────┼──────────┤');

    data.items.forEach((job: Job) => {
      const id = String(job.id).padEnd(3);
      const title = job.title.substring(0, 24).padEnd(24);
      const company = job.company.substring(0, 8).padEnd(8);
      const fit = String(job.fit_score).padEnd(6);
      const ats = String(job.ats_score).padEnd(8);
      console.log(`│ ${id} │ ${title} │ ${company} │ ${fit} │ ${ats} │`);
    });

    console.log('└─────┴──────────────────────────┴──────────┴────────┴──────────┘');
  } catch (error) {
    log('ERROR', `List failed: ${error}`);
  }
}

async function jobsFilter() {
  const minScore = await ask('Minimum fit score (0-100): ');
  const company = await ask('Filter by company (leave blank for all): ');

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    let filtered = data.items || [];

    if (minScore) {
      filtered = filtered.filter((j: Job) => j.fit_score >= parseInt(minScore));
    }

    if (company) {
      filtered = filtered.filter((j: Job) =>
        j.company.toLowerCase().includes(company.toLowerCase())
      );
    }

    console.log(`\n✅ Found ${filtered.length} matching jobs\n`);
    filtered.forEach((job: Job, i: number) => {
      console.log(`${i + 1}. ${job.title} @ ${job.company} (Fit: ${job.fit_score}%)`);
    });
  } catch (error) {
    log('ERROR', `Filter failed: ${error}`);
  }
}

// ════════════════════════════════════════════════════════════════
// SCORING & QUALITY GATES
// ════════════════════════════════════════════════════════════════

async function scoreAnalyze() {
  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    console.log('\n📊 Quality Score Analysis\n');
    console.log('┌─────┬──────────────────────┬──────┬──────┬─────┬─────┬───────┐');
    console.log('│ ID  │ Job                  │ Fit  │ ATS  │ HM  │ Rec │ Truth │');
    console.log('├─────┼──────────────────────┼──────┼──────┼─────┼─────┼───────┤');

    data.items.forEach((job: Job) => {
      const id = String(job.id).padEnd(3);
      const title = job.title.substring(0, 20).padEnd(20);
      const fit = String(job.fit_score).padEnd(4);
      const ats = String(job.ats_score).padEnd(4);
      const hm = String(job.hm_score).padEnd(3);
      const rec = String(job.recruiter_score).padEnd(3);
      const truth = String(job.truthfulness_score).padEnd(5);
      console.log(`│ ${id} │ ${title} │ ${fit} │ ${ats} │ ${hm} │ ${rec} │ ${truth} │`);
    });

    console.log('└─────┴──────────────────────┴──────┴──────┴─────┴─────┴───────┘');
  } catch (error) {
    log('ERROR', `Analysis failed: ${error}`);
  }
}

function showQualityGates() {
  console.log('\n🔒 Quality Gates Required for Application\n');
  console.log('┌──────────────────────────┬───────────┬─────────┐');
  console.log('│ Gate                     │ Threshold │ Status  │');
  console.log('├──────────────────────────┼───────────┼─────────┤');
  console.log('│ Fit Score                │ ≥ 80%     │ ✅      │');
  console.log('│ ATS Score                │ ≥ 90%     │ ✅      │');
  console.log('│ Resume Truth             │ ≥ 95%     │ ✅      │');
  console.log('│ HM Appeal                │ ≥ 85%     │ ✅      │');
  console.log('│ Recruiter Clarity        │ ≥ 85%     │ ✅      │');
  console.log('│ SAD Score                │ ≥ 80%     │ ✅      │');
  console.log('└──────────────────────────┴───────────┴─────────┘');
  console.log('\n💡 All gates must pass before application is submitted.\n');
}

// ════════════════════════════════════════════════════════════════
// APPLICATION COMMANDS
// ════════════════════════════════════════════════════════════════

async function applyToJob(jobId?: string) {
  const id = jobId || (await ask('Job ID to apply for: '));
  if (!id) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;
    const job = data.items.find((j: Job) => String(j.id) === String(id));

    if (!job) {
      log('ERROR', `Job ${id} not found`);
      return;
    }

    console.log(`\n✉️  Applying to: ${job.title} @ ${job.company}\n`);

    // Show quality gates
    const gates = [
      { name: 'Fit Score', value: job.fit_score, threshold: 80 },
      { name: 'ATS Score', value: job.ats_score, threshold: 90 },
      { name: 'Resume Truth', value: job.truthfulness_score, threshold: 95 },
      { name: 'HM Appeal', value: job.hm_score, threshold: 85 },
      { name: 'Recruiter Clarity', value: job.recruiter_score, threshold: 85 },
      { name: 'SAD Score', value: job.sad_score, threshold: 80 },
    ];

    console.log('Validating quality gates:\n');
    let allPassed = true;
    for (const gate of gates) {
      const pass = gate.value >= gate.threshold;
      const mark = pass ? '✅' : '❌';
      console.log(`${mark} ${gate.name.padEnd(20)} ${gate.value}% >= ${gate.threshold}%`);
      if (!pass) allPassed = false;
    }

    if (!allPassed) {
      console.log('\n❌ Not all gates passed. Application blocked.\n');
      return;
    }

    console.log('\n🚀 All gates passed!\n');
    console.log('📄 Generating tailored resume with Aakash...');

    // Generate tailored resume
    let tailoredResume = '';
    try {
      const resumeContent = await previewResume(job);
      tailoredResume = resumeContent;
      console.log('✅ Resume tailored\n');
    } catch (error) {
      console.log(`⚠️  Resume generation failed, using default: ${error}\n`);
      tailoredResume = `Resume for ${job.title} at ${job.company}`;
    }

    console.log('🚀 Submitting application to OpenClaw...\n');

    const applyRes = await fetch(`${API_BASE}/api/jobos/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: parseInt(id),
        jobTitle: job.title,
        company: job.company,
        resume: tailoredResume,
        coverLetter: `Tailored cover letter for ${job.title} at ${job.company}`,
      }),
    });

    const result = (await applyRes.json()) as any;

    if (result.ok) {
      console.log('✅ Application submitted successfully!');
      console.log(`   Application ID: ${result.applicationId}`);
      console.log(`   Job: ${job.title} @ ${job.company}`);
      console.log(`   Status: ${result.status}`);
      console.log(`   Submitted: ${result.appliedAt}\n`);

      log('INFO', `Applied to ${job.title} @ ${job.company}`);
    } else {
      console.log(`❌ Application failed: ${result.error}\n`);
    }
  } catch (error) {
    log('ERROR', `Apply failed: ${error}`);
  }
}

async function applyBatch() {
  const count = await ask('How many top jobs to apply to? ');
  const limit = parseInt(count) || 5;

  console.log(`\n🚀 Batch applying to top ${limit} jobs...\n`);

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const jobs = data.items.slice(0, limit);
    let applied = 0;
    let blocked = 0;

    for (const job of jobs) {
      const allPass =
        job.fit_score >= 80 &&
        job.ats_score >= 90 &&
        job.truthfulness_score >= 95 &&
        job.hm_score >= 85 &&
        job.recruiter_score >= 85 &&
        job.sad_score >= 80;

      if (!allPass) {
        console.log(`❌ ${job.title} @ ${job.company} - gates failed`);
        blocked++;
        continue;
      }

      try {
        // Generate tailored resume
        let resumeContent = '';
        try {
          resumeContent = await previewResume(job);
        } catch (error) {
          resumeContent = `Resume for ${job.title} at ${job.company}`;
        }

        const applyRes = await fetch(`${API_BASE}/api/jobos/apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.id,
            jobTitle: job.title,
            company: job.company,
            resume: resumeContent,
            coverLetter: `Tailored cover letter for ${job.title} at ${job.company}`,
          }),
        });

        const result = (await applyRes.json()) as any;

        if (result.ok) {
          console.log(`✅ ${job.title} @ ${job.company} (ID: ${result.applicationId})`);
          applied++;
        } else {
          console.log(`❌ ${job.title} @ ${job.company} - ${result.error}`);
          blocked++;
        }
      } catch (error) {
        blocked++;
      }
    }

    console.log(`\n📊 Batch Results:`);
    console.log(`   Applied: ${applied}`);
    console.log(`   Blocked: ${blocked}`);
    console.log(`   Total: ${applied + blocked}\n`);
  } catch (error) {
    log('ERROR', `Batch apply failed: ${error}`);
  }
}

// ════════════════════════════════════════════════════════════════
// NETWORKING COMMANDS
// ════════════════════════════════════════════════════════════════

async function networkSingle(jobId?: string) {
  const id = jobId || (await ask('Job ID to network with: '));
  if (!id) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;
    const job = data.items.find((j: Job) => String(j.id) === String(id));

    if (!job) {
      log('ERROR', `Job ${id} not found`);
      return;
    }

    console.log(`\n💬 Networking with: ${job.title} @ ${job.company}\n`);

    const email = await ask('Hiring manager email: ');
    const name = await ask('Hiring manager name: ');

    const networkRes = await fetch(`${API_BASE}/api/hermes/outreach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: parseInt(id),
        jobTitle: job.title,
        company: job.company,
        contact: { name, email },
      }),
    });

    const result = (await networkRes.json()) as any;

    if (result.ok) {
      console.log(`\n✅ Networking message sent!`);
      console.log(`   To: ${name} (${email})`);
      console.log(`   Via: ${result.sentVia}`);
      console.log(`   Tracking ID: ${result.trackingId}\n`);
    } else {
      console.log(`\n❌ Failed: ${result.error}\n`);
    }
  } catch (error) {
    log('ERROR', `Network failed: ${error}`);
  }
}

// ════════════════════════════════════════════════════════════════
// PIPELINE COMMANDS
// ════════════════════════════════════════════════════════════════

async function pipelineStatus() {
  console.log('\n📊 Job Pipeline Status\n');

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const stats = {
      discovered: 0,
      qualified: 0,
      ready: 0,
      applied: 0,
      blocked: 0,
    };

    data.items.forEach((job: Job) => {
      stats.discovered++;
      if (job.fit_score >= 80) stats.qualified++;
      if (
        job.fit_score >= 80 &&
        job.ats_score >= 90 &&
        job.truthfulness_score >= 95 &&
        job.hm_score >= 85
      ) {
        stats.ready++;
      }
      if (job.status === 'applied') stats.applied++;
      if (job.status === 'blocked') stats.blocked++;
    });

    console.log('┌──────────────┬───────┐');
    console.log('│ Stage        │ Count │');
    console.log('├──────────────┼───────┤');
    console.log(`│ Discovered   │ ${stats.discovered.toString().padEnd(5)} │`);
    console.log(`│ Qualified    │ ${stats.qualified.toString().padEnd(5)} │`);
    console.log(`│ Ready Apply  │ ${stats.ready.toString().padEnd(5)} │`);
    console.log(`│ Applied      │ ${stats.applied.toString().padEnd(5)} │`);
    console.log(`│ Blocked      │ ${stats.blocked.toString().padEnd(5)} │`);
    console.log('└──────────────┴───────┘\n');
  } catch (error) {
    log('ERROR', `Status check failed: ${error}`);
  }
}

// ════════════════════════════════════════════════════════════════
// TRACKING & REPORTING
// ════════════════════════════════════════════════════════════════

async function trackApplications() {
  console.log('\n📋 Application Tracking\n');
  console.log('Note: Full tracking available in dashboard\n');
  console.log('http://localhost:3001 (when frontend is built)\n');

  try {
    const res = await fetch(`${API_BASE}/api/hermes/status`);
    const status = (await res.json()) as any;

    console.log('📊 Outreach Channels Available:\n');
    console.log(`  📧 Email:    ${status.channels.nylas ? '✅' : '❌'}`);
    console.log(`  💬 iMessage: ${status.channels.imessage ? '✅' : '❌'}`);
    console.log(`  📱 SMS:      ${status.channels.twilio ? '✅' : '❌'}\n`);
  } catch (error) {
    log('ERROR', `Tracking failed: ${error}`);
  }
}

// ════════════════════════════════════════════════════════════════
// CONFIGURATION
// ════════════════════════════════════════════════════════════════

async function configShow() {
  const config = loadConfig();
  console.log('\n⚙️  Current Configuration\n');
  console.log('┌──────────────────────────┬─────────────────────┐');
  console.log('│ Setting                  │ Value               │');
  console.log('├──────────────────────────┼─────────────────────┤');
  console.log(`│ Default Resume           │ ${config.defaultResume.padEnd(19)} │`);
  console.log(`│ Auto Network             │ ${String(config.autoNetwork).padEnd(19)} │`);
  console.log(`│ Quality Threshold        │ ${String(config.qualityThreshold + '%').padEnd(19)} │`);
  console.log(`│ Max Jobs Per Run         │ ${String(config.maxJobsPerRun).padEnd(19)} │`);
  console.log('└──────────────────────────┴─────────────────────┘\n');
}

async function configSet() {
  const config = loadConfig();
  console.log('\nConfigure Settings:\n');

  const resume = await ask(`Resume file [${config.defaultResume}]: `);
  if (resume) config.defaultResume = resume;

  const threshold = await ask(`Quality threshold [${config.qualityThreshold}]: `);
  if (threshold) config.qualityThreshold = parseInt(threshold);

  const maxJobs = await ask(`Max jobs per run [${config.maxJobsPerRun}]: `);
  if (maxJobs) config.maxJobsPerRun = parseInt(maxJobs);

  saveConfig(config);
}

// ════════════════════════════════════════════════════════════════
// STATUS & HEALTH
// ════════════════════════════════════════════════════════════════

async function statusCheck() {
  console.log('\n🔍 System Health Check\n');

  const checks = [
    { name: 'Backend API', url: `${API_BASE}/api/jobos/jobs` },
    { name: 'Hermes Outreach', url: `${API_BASE}/api/hermes/status` },
  ];

  for (const check of checks) {
    try {
      const res = await fetch(check.url, { signal: AbortSignal.timeout(5000) });
      const ok = res.ok;
      console.log(`${ok ? '✅' : '❌'} ${check.name.padEnd(20)} ${ok ? 'OK' : 'FAILED'}`);
    } catch (error) {
      console.log(`❌ ${check.name.padEnd(20)} ERROR`);
    }
  }

  console.log();
}

// ════════════════════════════════════════════════════════════════
// APPLICATIONS MANAGEMENT
// ════════════════════════════════════════════════════════════════

async function applicationsList() {
  const apps = tracker.getAllApplications();

  if (apps.length === 0) {
    console.log('\n📋 No applications yet\n');
    return;
  }

  console.log(`\n📋 Applications (${apps.length})\n`);
  console.log('┌─────┬──────────────────────┬──────────────┬──────────────┬──────────┐');
  console.log('│ ID  │ Job Title            │ Company      │ Applied At   │ Status   │');
  console.log('├─────┼──────────────────────┼──────────────┼──────────────┼──────────┤');

  apps.forEach((app: any) => {
    const id = String(app.id || app.applicationId || '').substring(0, 5).padEnd(3);
    const title = (app.title || app.jobTitle || 'Unknown').substring(0, 20).padEnd(20);
    const company = (app.company || 'N/A').substring(0, 12).padEnd(12);
    const date = app.appliedAt ? new Date(app.appliedAt).toLocaleDateString().padEnd(12) : 'N/A'.padEnd(12);
    const status = (app.status || 'pending').padEnd(8);
    console.log(`│ ${id} │ ${title} │ ${company} │ ${date} │ ${status} │`);
  });

  console.log('└─────┴──────────────────────┴──────────────┴──────────────┴──────────┘\n');
}

async function applicationsDetail(appId?: string) {
  const id = appId || (await ask('Application ID: '));
  if (!id) return;

  const app = tracker.getApplication(id);

  if (!app) {
    console.log(`\n❌ Application not found: ${id}\n`);
    return;
  }

  console.log(`\n📋 Application Details\n`);
  console.log(`Job:        ${app.jobTitle}`);
  console.log(`Company:    ${app.company}`);
  console.log(`Applied:    ${new Date(app.appliedAt).toLocaleString()}`);
  console.log(`Status:     ${app.status}`);
  console.log(`Resume:     ${app.resumeUsed}`);
  console.log(`Cover Letter: ${app.coverLetterUsed}`);
  if (app.notes) console.log(`Notes:      ${app.notes}`);
  console.log();
}

async function applicationsExport(format?: string) {
  const fmt = format || (await ask('Format [csv/json]: '));

  let content = '';
  let filename = '';

  if (fmt.toLowerCase() === 'csv') {
    content = tracker.exportToCSV();
    filename = `applications_${Date.now()}.csv`;
  } else {
    content = tracker.exportToJSON();
    filename = `applications_${Date.now()}.json`;
  }

  try {
    const exportPath = path.join(process.env.HOME || '', 'hiring-os-exports', filename);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    fs.writeFileSync(exportPath, content);
    console.log(`\n✅ Exported to: ${exportPath}\n`);
  } catch (error) {
    console.log(`\n❌ Export failed: ${error}\n`);
  }
}

// ════════════════════════════════════════════════════════════════
// ADVANCED JOB COMMANDS
// ════════════════════════════════════════════════════════════════

async function jobsDetailView(jobId?: string) {
  const id = jobId || (await ask('Job ID: '));
  if (!id) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;
    const job = data.items.find((j: Job) => String(j.id) === String(id));

    if (!job) {
      console.log(`\n❌ Job not found: ${id}\n`);
      return;
    }

    const analysis = analyzer.analyzeJob(job);

    console.log(`\n📊 Job Details: ${job.title} @ ${job.company}\n`);
    console.log(`Location:    ${job.location}`);
    console.log(`Source:      ${job.source}`);
    console.log(`URL:         ${job.url || 'N/A'}\n`);

    console.log('Scores:');
    console.log(`  Fit:              ${job.fit_score}%`);
    console.log(`  ATS:              ${job.ats_score}%`);
    console.log(`  Recruiter:        ${job.recruiter_score}%`);
    console.log(`  HM Appeal:        ${job.hm_score}%`);
    console.log(`  Resume Truth:     ${job.truthfulness_score}%`);
    console.log(`  SAD:              ${job.sad_score}%\n`);

    console.log('Why Good Fit:');
    analysis.whyGoodFit.forEach((w) => console.log(`  ✅ ${w}`));

    if (analysis.concerns.length > 0) {
      console.log('\nConcerns:');
      analysis.concerns.forEach((c) => console.log(`  ⚠️  ${c}`));
    }

    console.log('\nRecommendations:');
    analysis.recommendations.forEach((r) => console.log(`  💡 ${r}`));

    console.log();
  } catch (error) {
    log('ERROR', `Job detail failed: ${error}`);
  }
}

async function jobsAnalyze(jobId?: string) {
  const id = jobId || (await ask('Job ID to analyze: '));
  if (!id) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;
    const job = data.items.find((j: Job) => String(j.id) === String(id));

    if (!job) {
      console.log(`\n❌ Job not found\n`);
      return;
    }

    const analysis = analyzer.analyzeJob(job);

    console.log(`\n🔍 Analysis: ${analysis.title}\n`);
    console.log(`Match Score: ${analysis.matchScore}%\n`);

    console.log('Strengths:');
    analysis.whyGoodFit.forEach((w) => console.log(`  ✅ ${w}`));

    console.log('\nRecommendations:');
    analysis.recommendations.forEach((r) => console.log(`  💡 ${r}`));

    console.log();
  } catch (error) {
    console.log(`\n❌ Analysis failed: ${error}\n`);
  }
}

async function jobsCompare(job1Id?: string, job2Id?: string) {
  const id1 = job1Id || (await ask('First job ID: '));
  const id2 = job2Id || (await ask('Second job ID: '));

  if (!id1 || !id2) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const job1 = data.items.find((j: Job) => String(j.id) === String(id1));
    const job2 = data.items.find((j: Job) => String(j.id) === String(id2));

    if (!job1 || !job2) {
      console.log(`\n❌ One or both jobs not found\n`);
      return;
    }

    const comparison = analyzer.compareJobs(job1, job2);

    console.log(`\n🔀 Comparing Jobs\n`);
    console.log(`Job 1: ${job1.title} @ ${job1.company}`);
    console.log(`Job 2: ${job2.title} @ ${job2.company}\n`);

    console.log(`Better option: ${comparison.better}\n`);
    console.log('Reasons:');
    comparison.reasons.forEach((r) => console.log(`  • ${r}`));
    console.log();
  } catch (error) {
    console.log(`\n❌ Comparison failed: ${error}\n`);
  }
}

async function jobsAdvancedFilter() {
  console.log('\n🔍 Advanced Filtering\n');

  const company = await ask('Company (optional): ');
  const minScore = await ask('Min fit score (optional): ');
  const keyword = await ask('Keywords comma-separated (optional): ');

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const filtered = analyzer.filterJobs(data.items, {
      company: company || undefined,
      minScore: minScore ? parseInt(minScore) : undefined,
      keyword: keyword || undefined,
    });

    console.log(`\n✅ Found ${filtered.length} matching jobs\n`);
    filtered.forEach((job: Job, i: number) => {
      console.log(`${i + 1}. ${job.title} @ ${job.company} (Fit: ${job.fit_score}%)`);
    });
    console.log();
  } catch (error) {
    console.log(`\n❌ Filter failed: ${error}\n`);
  }
}

async function jobsSearch() {
  const query = await ask('Search query: ');
  if (!query) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const results = analyzer.searchJobs(data.items, query);

    console.log(`\n🔍 Search Results for "${query}"\n`);
    console.log(`Found: ${results.length} jobs\n`);

    results.slice(0, 10).forEach((job: Job, i: number) => {
      console.log(`${i + 1}. ${job.title} @ ${job.company} (${job.location})`);
    });

    if (results.length > 10) {
      console.log(`\n... and ${results.length - 10} more`);
    }
    console.log();
  } catch (error) {
    console.log(`\n❌ Search failed: ${error}\n`);
  }
}

async function jobsTrending() {
  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const trending = analyzer.getTrending(data.items);

    console.log(`\n🔥 Trending Companies\n`);
    trending.forEach((item, i) => {
      console.log(`${i + 1}. ${item.company.padEnd(20)} ${item.count} jobs`);
    });
    console.log();
  } catch (error) {
    console.log(`\n❌ Trending failed: ${error}\n`);
  }
}

async function jobsRecommendations() {
  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const recommended = analyzer.getRecommendations(data.items);

    console.log(`\n💡 Top Recommendations\n`);
    console.log('Based on fit score, ATS match, and HM appeal:\n');

    recommended.forEach((job: Job, i: number) => {
      const score = Math.round((job.fit_score + job.ats_score + job.hm_score) / 3);
      console.log(`${i + 1}. ${job.title} @ ${job.company}`);
      console.log(`   Score: ${score}% | Fit: ${job.fit_score}% | ATS: ${job.ats_score}%\n`);
    });
  } catch (error) {
    console.log(`\n❌ Recommendations failed: ${error}\n`);
  }
}

// ════════════════════════════════════════════════════════════════
// RESUME ADVANCED COMMANDS
// ════════════════════════════════════════════════════════════════

async function resumeList() {
  const resumePath = path.join(process.env.HOME || '', 'pm-job-engine', 'tailored-resumes');

  try {
    if (!fs.existsSync(resumePath)) {
      console.log('\n📄 No tailored resumes yet\n');
      return;
    }

    const files = fs.readdirSync(resumePath).filter((f) => f.endsWith('.pdf'));

    console.log(`\n📄 Tailored Resumes (${files.length})\n`);
    files.forEach((file, i) => {
      const stat = fs.statSync(path.join(resumePath, file));
      const size = (stat.size / 1024).toFixed(1);
      console.log(`${i + 1}. ${file} (${size}KB)`);
    });
    console.log();
  } catch (error) {
    console.log(`\n❌ Failed to list resumes: ${error}\n`);
  }
}

// ════════════════════════════════════════════════════════════════
// REPORTING & ANALYTICS
// ════════════════════════════════════════════════════════════════

async function reportSummary() {
  const reporter = new Reporter(tracker);
  const days = 7;
  console.log(reporter.generateSummary(days));
}

async function reportMetrics() {
  const reporter = new Reporter(tracker);
  console.log(reporter.generateMetrics());
}

async function reportPipeline() {
  const reporter = new Reporter(tracker);
  console.log(reporter.generatePipelineReport());
}

// ════════════════════════════════════════════════════════════════
// CALENDAR & INTERVIEW TRACKING
// ════════════════════════════════════════════════════════════════

async function calendarAdd() {
  console.log('\n📅 Add Calendar Event\n');

  const title = await ask('Event title (e.g., Phone Screen): ');
  const company = await ask('Company: ');
  const eventType = await ask('Type [interview|phone_screen|offer|rejection|followup]: ');
  const date = await ask('Date (YYYY-MM-DD): ');
  const time = await ask('Time (HH:MM): ');
  const location = await ask('Location (optional): ');
  const notes = await ask('Notes (optional): ');

  try {
    const startTime = new Date(`${date}T${time}:00`);

    const event = calendar.addEvent({
      title,
      company,
      jobId: `evt-${Date.now()}`,
      eventType: eventType as any,
      startTime: startTime.toISOString(),
      location: location || undefined,
      notes: notes || undefined,
      reminder: 60, // 1 hour reminder by default
    });

    console.log(`\n✅ Event added: ${event.title} @ ${event.company}`);
    console.log(`   Time: ${new Date(event.startTime).toLocaleString()}\n`);
  } catch (error) {
    console.log(`\n❌ Failed to add event: ${error}\n`);
  }
}

async function calendarList() {
  const events = calendar.getAllEvents();

  if (events.length === 0) {
    console.log('\n📅 No calendar events\n');
    return;
  }

  console.log(`\n📅 Calendar Events (${events.length})\n`);
  console.log('┌───┬──────────────┬─────────────────┬──────────────┬───────────────┐');
  console.log('│ # │ Date & Time  │ Type            │ Company      │ Title         │');
  console.log('├───┼──────────────┼─────────────────┼──────────────┼───────────────┤');

  events.forEach((evt, i) => {
    const dt = new Date(evt.startTime);
    const dateStr = dt.toLocaleDateString().padEnd(10);
    const timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).padEnd(5);
    const type = evt.eventType.padEnd(15);
    const comp = evt.company.substring(0, 12).padEnd(12);
    const ttl = evt.title.substring(0, 13).padEnd(13);
    console.log(`│ ${(i + 1).toString().padEnd(1)} │ ${dateStr} ${timeStr} │ ${type} │ ${comp} │ ${ttl} │`);
  });

  console.log('└───┴──────────────┴─────────────────┴──────────────┴───────────────┘\n');
}

async function calendarUpcoming() {
  const days = parseInt(await ask('Days ahead to check (default 7): ')) || 7;
  const events = calendar.getUpcomingEvents(days);

  if (events.length === 0) {
    console.log(`\n📅 No upcoming events in next ${days} days\n`);
    return;
  }

  console.log(`\n📅 Upcoming Events (Next ${days} Days)\n`);

  events.forEach((evt) => {
    const dt = new Date(evt.startTime);
    console.log(`${dt.toLocaleString().padEnd(20)} ${evt.eventType.padEnd(15)} ${evt.title} @ ${evt.company}`);
  });

  console.log();
}

async function calendarStats() {
  const stats = calendar.getStats();

  console.log(`\n📊 Calendar Statistics\n`);
  console.log(`Total Events:        ${stats.total}`);
  console.log(`Interviews:          ${stats.interviews}`);
  console.log(`Phone Screens:       ${stats.phoneScreens}`);
  console.log(`Offers:              ${stats.offers}`);
  console.log(`Rejections:          ${stats.rejections}`);
  console.log(`Upcoming (7 days):   ${stats.upcoming}\n`);
}

// ════════════════════════════════════════════════════════════════
// RESUME GENERATION (AAKASH)
// ════════════════════════════════════════════════════════════════

async function resumePreview(jobId?: string) {
  const id = jobId || (await ask('Job ID for resume preview: '));
  if (!id) return;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;
    const job = data.items.find((j: any) => String(j.id) === String(id));

    if (!job) {
      log('ERROR', `Job ${id} not found`);
      return;
    }

    console.log(`\n📄 Resume Preview for ${job.title} @ ${job.company}\n`);
    console.log('Generating tailored resume...\n');

    const preview = await previewResume(job);

    // Show first 40 lines
    const lines = preview.split('\n').slice(0, 40);
    console.log(lines.join('\n'));
    console.log('\n... (truncated)\n');

    log('INFO', `Resume preview generated for ${job.title}`);
  } catch (error) {
    log('ERROR', `Preview failed: ${error}`);
  }
}

async function resumeGenerate(jobId?: string) {
  const id = jobId || (await ask('Job ID to generate resume for: '));
  if (!id) return;

  const format = await ask('Format [pdf/docx/both] (default: pdf): ');
  const fmt = (format || 'pdf') as 'pdf' | 'docx' | 'both';

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;
    const job = data.items.find((j: any) => String(j.id) === String(id));

    if (!job) {
      log('ERROR', `Job ${id} not found`);
      return;
    }

    console.log(`\n🎯 Generating Resume for ${job.title} @ ${job.company}\n`);
    console.log('Step 1: Analyzing job requirements...');
    console.log('Step 2: Tailoring resume content...');
    console.log('Step 3: Generating document...\n');

    const result = await generateFullResume(job, fmt);

    console.log('✅ Resume Generated Successfully!\n');

    if (result.pdf) {
      console.log(`📄 PDF: ${result.pdf}`);
      console.log(`   Ready to submit to job application\n`);
    }

    if (result.docx) {
      console.log(`📝 DOCX: ${result.docx}`);
      console.log(`   Ready to submit or edit\n`);
    }

    log('INFO', `Resume generated for ${job.title} @ ${job.company}`);
  } catch (error) {
    log('ERROR', `Generation failed: ${error}`);
  }
}

async function resumeBatch() {
  const count = await ask('How many resumes to generate? ');
  const limit = parseInt(count) || 3;

  console.log(`\n🚀 Batch generating resumes for top ${limit} jobs...\n`);

  try {
    const res = await fetch(`${API_BASE}/api/jobos/jobs`);
    const data = (await res.json()) as any;

    const jobs = data.items.slice(0, limit);
    let generated = 0;
    let failed = 0;

    for (const job of jobs) {
      try {
        console.log(`📄 ${job.title} @ ${job.company}...`);
        const result = await generateFullResume(job, 'pdf');

        if (result.pdf) {
          console.log(`   ✅ Generated: ${path.basename(result.pdf)}`);
          generated++;
        }
      } catch (error) {
        console.log(`   ❌ Failed: ${error}`);
        failed++;
      }
    }

    console.log(`\n📊 Batch Results:`);
    console.log(`   Generated: ${generated}`);
    console.log(`   Failed: ${failed}`);
    console.log(`   Total: ${generated + failed}\n`);
  } catch (error) {
    log('ERROR', `Batch generation failed: ${error}`);
  }
}

// ════════════════════════════════════════════════════════════════
// AGENT MANAGEMENT
// ════════════════════════════════════════════════════════════════

function agentsList() {
  const agents = orchestrator.listAgents();
  console.log('\n🤖 Agents\n');
  console.log('┌──────────────┬──────────┬────────────────────────┐');
  console.log('│ Agent        │ Status   │ Config                 │');
  console.log('├──────────────┼──────────┼────────────────────────┤');

  agents.forEach((agent) => {
    const statusEmoji = agent.status === 'running' ? '🟢' : agent.status === 'paused' ? '🟡' : '⚪';
    const config = `Enabled: ${agent.config.enabled ? 'Yes' : 'No'}`;
    console.log(`│ ${statusEmoji} ${agent.name.padEnd(10)} │ ${agent.status.padEnd(8)} │ ${config.padEnd(22)} │`);
  });

  console.log('└──────────────┴──────────┴────────────────────────┘\n');
}

async function agentsStart(name?: string) {
  const agentName = name || (await ask('Agent to start: '));
  if (!agentName) return;

  const success = orchestrator.startAgent(agentName);

  if (success) {
    console.log(`\n✅ ${agentName} started\n`);
    log('INFO', `Agent ${agentName} started`);
  } else {
    console.log(`\n❌ Agent not found: ${agentName}\n`);
  }
}

async function agentsStop(name?: string) {
  const agentName = name || (await ask('Agent to stop: '));
  if (!agentName) return;

  const success = orchestrator.stopAgent(agentName);

  if (success) {
    console.log(`\n✅ ${agentName} stopped\n`);
  } else {
    console.log(`\n❌ Agent not found: ${agentName}\n`);
  }
}

async function agentsPause(name?: string) {
  const agentName = name || (await ask('Agent to pause: '));
  if (!agentName) return;

  const success = orchestrator.pauseAgent(agentName);

  if (success) {
    console.log(`\n⏸️  ${agentName} paused\n`);
  } else {
    console.log(`\n❌ Agent not found: ${agentName}\n`);
  }
}

function agentsStatus() {
  const report = orchestrator.getStatusReport();
  console.log(report);
}

async function autopilotStart() {
  console.log('\n🚀 Starting Autopilot...\n');
  console.log('Autopilot will:');
  console.log('  1. Discover jobs from all sources');
  console.log('  2. Score and rank jobs');
  console.log('  3. Auto-apply to qualified jobs');
  console.log('  4. Schedule networking outreach');
  console.log('  5. Track all applications\n');

  await orchestrator.runAutopilot();
  agentsStatus();
}

// ════════════════════════════════════════════════════════════════
// HELP & MAIN MENU
// ════════════════════════════════════════════════════════════════

function showHelp() {
  console.log(`
╔════════════════════════════════════════════════════════════════╗
║           HIRING OS CLI v2 - Job Application Platform          ║
║          Orchestrating Job Discovery, Application & Tracking   ║
╚════════════════════════════════════════════════════════════════╝

COMMAND GROUPS:

📋 JOBS
  jobs discover       - Discover jobs from all sources
  jobs list           - List all quality jobs
  jobs filter         - Filter jobs by criteria
  jobs detail <id>    - Deep dive into job details
  jobs analyze <id>   - Analyze job fit & recommendations
  jobs compare <id> <id> - Compare 2 jobs
  jobs advanced-filter - Advanced filtering (company, score, keywords)
  jobs search <query> - Full-text search jobs
  jobs trending       - Trending companies hiring
  jobs recommendations - AI-recommended jobs
  jobs quality-gates  - Show quality gate requirements

🎯 SCORING
  score analyze       - Analyze job scores
  score gates         - Show quality gates

📤 APPLICATION
  apply <id>          - Apply to a specific job
  apply batch         - Batch apply to top jobs
  apply status        - Check application status

💬 NETWORKING
  network <id>        - Send networking message
  network batch       - Batch network outreach

📋 APPLICATIONS MANAGEMENT
  applications list   - View all applications
  applications detail <id> - View application details
  applications export - Export to CSV/JSON

🔄 PIPELINE
  pipeline status     - Show job pipeline status
  pipeline auto       - Run full automated workflow

📄 RESUME (AAKASH)
  resume preview <id> - Preview tailored resume
  resume generate <id> - Generate PDF/DOCX resume
  resume batch        - Batch generate resumes
  resume list         - List all tailored resumes

📊 REPORTING & ANALYTICS
  report summary      - Weekly application summary
  report metrics      - Performance metrics
  report pipeline     - Pipeline analytics

📅 CALENDAR & INTERVIEWS
  calendar add        - Add interview/event
  calendar list       - View all calendar events
  calendar upcoming   - View upcoming events
  calendar stats      - Calendar statistics

🤖 AGENTS
  agents list         - List all agents
  agents start <name> - Start an agent
  agents stop <name>  - Stop an agent
  agents pause <name> - Pause an agent
  agents status       - Agent status report
  autopilot start     - Start full autopilot

⚙️  CONFIGURATION
  config show         - Show current settings
  config set          - Configure settings

🔍 SYSTEM
  status              - Check system health
  help                - Show this help

EXAMPLES:
  $ hiring-os jobs discover
  $ hiring-os apply 1
  $ hiring-os apply batch
  $ hiring-os network 1
  $ hiring-os pipeline status

QUALITY GATES (all required):
  ✅ Fit Score ≥ 80%          ✅ ATS Score ≥ 90%
  ✅ Resume Truth ≥ 95%       ✅ HM Appeal ≥ 85%
  ✅ Recruiter Clarity ≥ 85%  ✅ SAD Score ≥ 80%

For more info: hiring-os --help
  `);
}

// ════════════════════════════════════════════════════════════════
// MAIN
// ════════════════════════════════════════════════════════════════

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const subcommand = args[1];

  if (!command || command === 'help' || command === '--help') {
    showHelp();
    rl.close();
    return;
  }

  switch (command) {
    // Jobs
    case 'jobs':
      if (subcommand === 'discover') await jobsDiscover();
      else if (subcommand === 'list') await jobsList();
      else if (subcommand === 'filter') await jobsFilter();
      else if (subcommand === 'detail') await jobsDetailView(args[2]);
      else if (subcommand === 'analyze') await jobsAnalyze(args[2]);
      else if (subcommand === 'compare') await jobsCompare(args[2], args[3]);
      else if (subcommand === 'advanced-filter') await jobsAdvancedFilter();
      else if (subcommand === 'search') await jobsSearch();
      else if (subcommand === 'trending') await jobsTrending();
      else if (subcommand === 'recommendations') await jobsRecommendations();
      else if (subcommand === 'quality-gates') showQualityGates();
      else console.log('Usage: hiring-os jobs [discover|list|filter|detail|analyze|compare|advanced-filter|search|trending|recommendations]');
      break;

    // Scoring
    case 'score':
      if (subcommand === 'analyze') await scoreAnalyze();
      else if (subcommand === 'gates') showQualityGates();
      else console.log('Usage: hiring-os score [analyze|gates]');
      break;

    // Application
    case 'apply':
      if (subcommand === 'batch') await applyBatch();
      else if (subcommand === 'status') await pipelineStatus();
      else await applyToJob(subcommand);
      break;

    // Networking
    case 'network':
      if (subcommand === 'batch') {
        console.log('Batch networking: Coming soon');
      } else {
        await networkSingle(subcommand);
      }
      break;

    // Pipeline
    case 'pipeline':
      if (subcommand === 'status') await pipelineStatus();
      else if (subcommand === 'auto') console.log('Auto workflow: Coming soon');
      else console.log('Usage: hiring-os pipeline [status|auto]');
      break;

    // Tracking
    case 'track':
      if (subcommand === 'history') console.log('Application history: Coming soon');
      else await trackApplications();
      break;

    // Config
    case 'config':
      if (subcommand === 'show') await configShow();
      else if (subcommand === 'set') await configSet();
      else console.log('Usage: hiring-os config [show|set]');
      break;

    // Status
    case 'status':
      await statusCheck();
      break;

    // Resume
    case 'resume':
      if (subcommand === 'preview') await resumePreview(args[2]);
      else if (subcommand === 'generate') await resumeGenerate(args[2]);
      else if (subcommand === 'batch') await resumeBatch();
      else if (subcommand === 'list') await resumeList();
      else console.log('Usage: hiring-os resume [preview|generate|batch|list] [id]');
      break;

    // Applications
    case 'applications':
      if (subcommand === 'list') await applicationsList();
      else if (subcommand === 'detail') await applicationsDetail(args[2]);
      else if (subcommand === 'export') await applicationsExport(args[2]);
      else console.log('Usage: hiring-os applications [list|detail|export]');
      break;

    // Reporting
    case 'report':
      if (subcommand === 'summary') await reportSummary();
      else if (subcommand === 'metrics') await reportMetrics();
      else if (subcommand === 'pipeline') await reportPipeline();
      else console.log('Usage: hiring-os report [summary|metrics|pipeline]');
      break;

    // Calendar
    case 'calendar':
      if (subcommand === 'add') await calendarAdd();
      else if (subcommand === 'list') await calendarList();
      else if (subcommand === 'upcoming') await calendarUpcoming();
      else if (subcommand === 'stats') await calendarStats();
      else console.log('Usage: hiring-os calendar [add|list|upcoming|stats]');
      break;

    // Agents
    case 'agents':
      if (subcommand === 'list') agentsList();
      else if (subcommand === 'start') await agentsStart(args[2]);
      else if (subcommand === 'stop') await agentsStop(args[2]);
      else if (subcommand === 'pause') await agentsPause(args[2]);
      else if (subcommand === 'status') agentsStatus();
      else console.log('Usage: hiring-os agents [list|start|stop|pause|status] [name]');
      break;

    // Autopilot
    case 'autopilot':
      if (subcommand === 'start') await autopilotStart();
      else console.log('Usage: hiring-os autopilot [start]');
      break;

    default:
      console.log(`Unknown command: ${command}\n`);
      showHelp();
  }

  rl.close();
}

main().catch(console.error);
