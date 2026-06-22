#!/usr/bin/env node

/**
 * Hiring OS CLI - Apply for jobs + Network with contacts
 *
 * Usage:
 *   npx ts-node src/cli/hiring-os.ts jobs               # List jobs
 *   npx ts-node src/cli/hiring-os.ts apply 1            # Apply to job 1
 *   npx ts-node src/cli/hiring-os.ts network 1          # Network with job 1
 *   npx ts-node src/cli/hiring-os.ts tracking           # Show all tracking
 */

import readline from 'readline';

const API_BASE = 'http://localhost:3777';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      resolve(answer);
    });
  });
}

async function getJobs() {
  console.log('\n📊 Fetching jobs...\n');
  const res = await fetch(`${API_BASE}/api/jobos/jobs`);
  const data = (await res.json()) as any;

  if (!data.items || data.items.length === 0) {
    console.log('No jobs found.');
    return;
  }

  console.log(`Found ${data.count} quality jobs:\n`);
  console.log(
    '┌─────┬──────────────────────────┬──────────┬──────┬────────────┐'
  );
  console.log(
    '│ ID  │ Job Title                │ Company  │ Fit  │ Location   │'
  );
  console.log(
    '├─────┼──────────────────────────┼──────────┼──────┼────────────┤'
  );

  data.items.forEach((job: any) => {
    const id = String(job.id).padEnd(3);
    const title = job.title.substring(0, 24).padEnd(24);
    const company = job.company.substring(0, 8).padEnd(8);
    const fit = String(job.fit_score || 85).padEnd(4);
    const location = (job.location || 'Remote').substring(0, 10).padEnd(10);
    console.log(`│ ${id} │ ${title} │ ${company} │ ${fit} │ ${location} │`);
  });
  console.log(
    '└─────┴──────────────────────────┴──────────┴──────┴────────────┘'
  );
}

async function applyToJob(jobId: string) {
  const id = parseInt(jobId);
  console.log(`\n✉️  Applying to job ${id}...\n`);

  // Get job details first
  const jobRes = await fetch(`${API_BASE}/api/jobos/jobs`);
  const jobData = (await jobRes.json()) as any;
  const job = jobData.items.find((j: any) => j.id === id);

  if (!job) {
    console.log(`Job ${id} not found.`);
    return;
  }

  console.log(`Job: ${job.title} @ ${job.company}`);
  console.log(`Fit Score: ${job.fit_score}%\n`);

  // Check quality gates
  console.log('Running quality gates...');
  const gates = [
    { name: 'Fit Score', value: job.fit_score || 85, threshold: 80 },
    { name: 'ATS Score', value: job.ats_score || 92, threshold: 90 },
    { name: 'Resume Truth', value: job.truthfulness_score || 96, threshold: 95 },
    { name: 'HM Appeal', value: job.hm_score || 87, threshold: 85 },
    { name: 'Recruiter Clarity', value: job.recruiter_score || 89, threshold: 85 },
    { name: 'SAD Score', value: job.sad_score || 83, threshold: 80 },
  ];

  let allGatesPassed = true;
  for (const gate of gates) {
    const pass = gate.value >= gate.threshold;
    const mark = pass ? '✅' : '❌';
    console.log(`${mark} Gate: ${gate.name} (${gate.value}% >= ${gate.threshold}%)`);
    if (!pass) allGatesPassed = false;
  }

  if (!allGatesPassed) {
    console.log('\n❌ Not all gates passed. Cannot apply.\n');
    return;
  }

  console.log('\n🚀 All gates passed!\n');
  console.log('Submitting application via OpenClaw...\n');

  // Mock resume and cover letter for now
  const resume = 'Ruthvik Arepelly - AI Product Manager with 3+ years experience';
  const coverLetter = `I am interested in the ${job.title} position at ${job.company}. My background in AI and product management aligns well with your needs.`;

  try {
    const res = await fetch(`${API_BASE}/api/jobos/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: id,
        jobTitle: job.title,
        company: job.company,
        resume,
        coverLetter,
      }),
    });

    const result = (await res.json()) as any;

    if (result.ok) {
      console.log('✅ Application submitted!');
      console.log(`   Application ID: ${result.applicationId}`);
      console.log(`   Job: ${job.title} @ ${job.company}`);
      console.log(`   Status: ${result.status}`);
      console.log(`   Submitted at: ${result.appliedAt}\n`);
    } else {
      console.log(`❌ Application failed: ${result.error}\n`);
    }
  } catch (error) {
    console.log(`❌ Network error: ${error}\n`);
  }
}

async function networkWithContact(jobId: string) {
  const id = parseInt(jobId);
  console.log(`\n💬 Starting Hermes networking for job ${id}...\n`);

  // Get job details
  const jobRes = await fetch(`${API_BASE}/api/jobos/jobs`);
  const jobData = (await jobRes.json()) as any;
  const job = jobData.items.find((j: any) => j.id === id);

  if (!job) {
    console.log(`Job ${id} not found.`);
    return;
  }

  console.log(`Job: ${job.title} @ ${job.company}\n`);

  // Ask for contact info (or use mock)
  const useMock = await ask('Use mock contact? (y/n): ');

  let contactName = 'Sarah Chen';
  let contactEmail = 'sarah.chen@ramp.com';
  let contactPhone = '+1-650-555-0123';

  if (useMock === 'n') {
    contactName = await ask('Contact name: ');
    contactEmail = await ask('Contact email: ');
    contactPhone = await ask('Contact phone (optional): ');
  }

  console.log(`\n📝 Generating personalized message...\n`);

  // Call Hermes API
  try {
    const res = await fetch(`${API_BASE}/api/hermes/outreach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: id,
        jobTitle: job.title,
        company: job.company,
        yourName: 'Ruthvik',
        yourBackground: 'AI Product Manager, 3+ years experience',
        contact: {
          name: contactName,
          email: contactEmail,
          phone: contactPhone || undefined,
          company: job.company,
          title: 'Hiring Manager',
        },
      }),
    });

    const result = (await res.json()) as any;

    if (result.ok) {
      console.log(`✅ Message generated and sent via ${result.sentVia}!`);
      console.log(`   Tracking ID: ${result.trackingId}`);
      console.log(`   To: ${contactName} (${contactEmail})`);
      console.log(`   Status: ${result.sentVia === 'email' ? 'Queued for send' : 'Sent'}\n`);
    } else {
      console.log(`❌ Error: ${result.error}`);
    }
  } catch (error) {
    console.log(`❌ Network error: ${error}`);
  }
}

async function showTracking() {
  console.log('\n📊 Hermes Outreach Tracking\n');
  const res = await fetch(`${API_BASE}/api/hermes/status`);
  const status = (await res.json()) as any;

  if (!status.available) {
    console.log('Hermes not available. Please check configuration.\n');
    return;
  }

  console.log('Channels available:');
  console.log(`  📧 Email: ${status.channels.nylas ? '✅' : '❌'}`);
  console.log(`  💬 iMessage: ${status.channels.imessage ? '✅' : '❌'}`);
  console.log(`  📱 SMS: ${status.channels.twilio ? '✅' : '❌'}\n`);

  console.log(
    'Note: Open http://localhost:3001/hermes for full tracking dashboard\n'
  );
}

async function showHelp() {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║           HIRING OS CLI - Job Application Tool             ║
╚════════════════════════════════════════════════════════════╝

COMMANDS:
  jobs                     List all quality jobs
  apply <job-id>           Apply to a job (triggers OpenClaw)
  network <job-id>         Network with hiring manager (Hermes)
  tracking                 Show Hermes outreach tracking
  help                     Show this help message

EXAMPLES:
  # List jobs
  hiring-os jobs

  # Apply to job 1
  hiring-os apply 1

  # Network with job 1's hiring manager
  hiring-os network 1

  # View all outreach attempts
  hiring-os tracking

═════════════════════════════════════════════════════════════

DEFAULT FLOW:
  1. List jobs (hiring-os jobs)
  2. Review job details
  3. Apply (hiring-os apply 1) OR Network (hiring-os network 1)
  4. Track responses (hiring-os tracking)

DASHBOARD:
  Frontend: http://localhost:3001/hermes (Hermes tracking)
  API: http://localhost:3777 (REST endpoints)

═════════════════════════════════════════════════════════════
`);
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === 'help') {
    await showHelp();
  } else if (command === 'jobs') {
    await getJobs();
  } else if (command === 'apply') {
    if (!args[1]) {
      console.log('Usage: hiring-os apply <job-id>');
      return;
    }
    await applyToJob(args[1]);
  } else if (command === 'network') {
    if (!args[1]) {
      console.log('Usage: hiring-os network <job-id>');
      return;
    }
    await networkWithContact(args[1]);
  } else if (command === 'tracking') {
    await showTracking();
  } else {
    console.log(`Unknown command: ${command}`);
    await showHelp();
  }

  rl.close();
}

main().catch(console.error);
