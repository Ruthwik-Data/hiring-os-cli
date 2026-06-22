import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, HeadingLevel } from 'docx';
import { log } from '../lib/logging';

/**
 * Aakash Agent - Resume Tailoring Service
 * Reads base resume + context library
 * Tailors for specific jobs
 * Generates PDF/DOCX output
 */

interface Job {
  id: string | number;
  title: string;
  company: string;
  description: string;
}

interface TailoredResume {
  content: string;
  keywords: string[];
  score: number;
  format: 'text' | 'pdf' | 'docx';
}

const RESUME_BASE = path.join(process.env.HOME || '', 'pm-job-engine', 'resume_base.md');
const CONTEXT_DIR = path.join(process.env.HOME || '', 'pm-job-engine', 'context-library');
const OUTPUT_DIR = path.join(process.env.HOME || '', 'pm-job-engine', 'tailored-resumes');

// Ensure output directory exists
if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

interface ContextLibrary {
  resume_master: string;
  experience: string;
  projects: string;
  qa: string;
}

function loadContextLibrary(): ContextLibrary {
  const lib: ContextLibrary = {
    resume_master: '',
    experience: '',
    projects: '',
    qa: '',
  };

  try {
    if (fs.existsSync(path.join(CONTEXT_DIR, 'resume-master.md'))) {
      lib.resume_master = fs.readFileSync(path.join(CONTEXT_DIR, 'resume-master.md'), 'utf-8');
    }
    if (fs.existsSync(path.join(CONTEXT_DIR, 'experience-library.md'))) {
      lib.experience = fs.readFileSync(path.join(CONTEXT_DIR, 'experience-library.md'), 'utf-8');
    }
    if (fs.existsSync(path.join(CONTEXT_DIR, 'projects-library.md'))) {
      lib.projects = fs.readFileSync(path.join(CONTEXT_DIR, 'projects-library.md'), 'utf-8');
    }
    if (fs.existsSync(path.join(CONTEXT_DIR, 'qa-master.md'))) {
      lib.qa = fs.readFileSync(path.join(CONTEXT_DIR, 'qa-master.md'), 'utf-8');
    }
  } catch (error) {
    log('WARN', `[AAKASH] Failed to load context library: ${error}`);
  }

  return lib;
}

function extractKeywords(jobDescription: string): string[] {
  const keywords: string[] = [];

  // Extract technical skills
  const techKeywords = [
    'AI', 'LLM', 'RAG', 'ML', 'Python', 'SQL', 'API', 'product', 'strategy',
    'analytics', 'metrics', 'roadmap', 'stakeholder', 'cross-functional',
    'agile', 'sprint', 'leadership', 'innovation', 'startup', 'scale',
    'growth', 'user research', 'prototyping', 'experimentation',
    'data-driven', 'KPI', 'OKR', 'PRD', 'wireframe', 'prototype'
  ];

  const lowerDesc = jobDescription.toLowerCase();

  for (const keyword of techKeywords) {
    if (lowerDesc.includes(keyword.toLowerCase())) {
      keywords.push(keyword);
    }
  }

  return [...new Set(keywords)];
}

function calculateRelevanceScore(jobDescription: string, resume: string): number {
  const jobKeywords = extractKeywords(jobDescription);
  const resumeLower = resume.toLowerCase();

  let matches = 0;
  for (const keyword of jobKeywords) {
    if (resumeLower.includes(keyword.toLowerCase())) {
      matches++;
    }
  }

  return Math.round((matches / Math.max(jobKeywords.length, 1)) * 100);
}

function tailorResume(baseResume: string, job: Job, context: ContextLibrary): string {
  let tailored = baseResume;

  // Extract job-specific keywords
  const jobDesc = job.description || `${job.title} at ${job.company}`;
  const jobKeywords = extractKeywords(jobDesc);
  log('DEBUG', `[AAKASH] Job keywords: ${jobKeywords.join(', ')}`);

  // Emphasis mapping - which parts of resume to highlight
  const emphasizeMap: Record<string, string[]> = {
    AI: ['AI Product Manager', 'LLM', 'RAG', 'evaluation frameworks'],
    startup: ['Co-Founder', 'Photon Edu', 'zero to 1'],
    fintech: ['Photon Edu Fintech', 'payments', 'edtech'],
    operations: ['Digital Connect', 'operational'],
    product: ['Product Manager', 'product strategy', 'roadmapping'],
    scaling: ['75+ schools', 'scale', '10,000+ students'],
  };

  // Identify job focus areas
  const focus: string[] = [];
  for (const keyword of jobKeywords) {
    for (const [key, phrases] of Object.entries(emphasizeMap)) {
      if (phrases.some((p) => keyword.toLowerCase().includes(p.toLowerCase()))) {
        if (!focus.includes(key)) focus.push(key);
      }
    }
  }

  log('DEBUG', `[AAKASH] Focus areas: ${focus.join(', ')}`);

  // Reorder experience based on job focus
  if (focus.includes('AI')) {
    // Move AI roles to top
    tailored = tailored.replace(
      /### (AI Product Manager|Stealth AI).+?(?=###|$)/s,
      (match) => '\n' + match // Ensure it's early
    );
  }

  if (focus.includes('fintech')) {
    // Emphasize Photon Edu
    tailored = tailored.replace(
      /Photon Edu Fintech/g,
      '**Photon Edu Fintech** (Founder focus: Building B2B edtech at scale)'
    );
  }

  // Add skills section with relevant keywords
  const skillsSection = `
## Targeted Skills for ${job.company}

**Primary Focus:** ${focus.join(', ')}
**Relevant Keywords:** ${jobKeywords.slice(0, 5).join(', ')}
`;

  // Insert skills before closing
  tailored = tailored.replace(/(## Skills[\s\S]*?)(\n\n|$)/, skillsSection + '\n');

  return tailored;
}

async function generatePDF(content: string, job: Job, outputPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const doc = new PDFDocument();
      const stream = fs.createWriteStream(outputPath);

      doc.on('error', () => resolve(false));
      stream.on('error', () => resolve(false));

      doc.pipe(stream);

      // Header
      doc.fontSize(20).font('Helvetica-Bold').text('RUTHVIK AREPELLY', { align: 'center' });
      doc.fontSize(11).font('Helvetica').text(`Product Manager | ${job.company}`, { align: 'center' });
      doc.fontSize(9).text(`Tailored for: ${job.title}`, { align: 'center' });

      doc.moveTo(50, doc.y + 5).lineTo(550, doc.y + 5).stroke();
      doc.moveDown();

      // Split content into lines
      const lines = content.split('\n');

      for (const line of lines) {
        // Skip markdown headers, format as bold
        if (line.startsWith('##')) {
          const title = line.replace(/^#+\s*/, '').trim();
          doc.fontSize(12).font('Helvetica-Bold').text(title);
          doc.moveDown(0.3);
        } else if (line.startsWith('###')) {
          const subtitle = line.replace(/^#+\s*/, '').trim();
          doc.fontSize(11).font('Helvetica-Bold').text(subtitle);
        } else if (line.startsWith('-') || line.startsWith('*')) {
          const bullet = line.replace(/^[-*]\s*/, '').trim();
          doc.fontSize(10).font('Helvetica').text('• ' + bullet, { align: 'left' });
        } else if (line.trim()) {
          doc.fontSize(10).font('Helvetica').text(line.trim(), { width: 500 });
        } else {
          doc.moveDown(0.2);
        }
      }

      doc.end();

      stream.on('finish', () => resolve(true));
    } catch (error) {
      log('ERROR', `[AAKASH] PDF generation failed: ${error}`);
      resolve(false);
    }
  });
}

async function generateDocx(content: string, job: Job, outputPath: string): Promise<boolean> {
  try {
    const lines = content.split('\n');
    const paragraphs: Paragraph[] = [];

    // Title
    paragraphs.push(
      new Paragraph({
        text: 'RUTHVIK AREPELLY',
        heading: HeadingLevel.HEADING_1,
        alignment: 'center',
      })
    );

    paragraphs.push(
      new Paragraph({
        text: `Product Manager | ${job.company}`,
        alignment: 'center',
        spacing: { line: 100, after: 100 },
      })
    );

    // Content
    for (const line of lines) {
      if (line.startsWith('##')) {
        const title = line.replace(/^#+\s*/, '').trim();
        paragraphs.push(
          new Paragraph({
            text: title,
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 100 },
          })
        );
      } else if (line.startsWith('###')) {
        const subtitle = line.replace(/^#+\s*/, '').trim();
        paragraphs.push(
          new Paragraph({
            text: subtitle,
            heading: HeadingLevel.HEADING_3,
          })
        );
      } else if (line.startsWith('-') || line.startsWith('*')) {
        const bullet = line.replace(/^[-*]\s*/, '').trim();
        paragraphs.push(
          new Paragraph({
            text: bullet,
            bullet: { level: 0 },
          })
        );
      } else if (line.trim()) {
        paragraphs.push(
          new Paragraph({
            text: line.trim(),
            spacing: { line: 240 },
          })
        );
      }
    }

    const doc = new Document({ sections: [{ children: paragraphs }] });
    const buffer = await Packer.toBuffer(doc);

    fs.writeFileSync(outputPath, buffer);
    return true;
  } catch (error) {
    log('ERROR', `[AAKASH] DOCX generation failed: ${error}`);
    return false;
  }
}

export async function tailorResumeForJob(job: Job): Promise<TailoredResume> {
  log('INFO', `[AAKASH] Starting resume tailoring for ${job.title} @ ${job.company}`);

  try {
    // Load base resume
    if (!fs.existsSync(RESUME_BASE)) {
      log('ERROR', `[AAKASH] Base resume not found at ${RESUME_BASE}`);
      throw new Error('Base resume not found');
    }

    const baseResume = fs.readFileSync(RESUME_BASE, 'utf-8');
    const context = loadContextLibrary();

    // Tailor resume
    const jobDesc = job.description || `${job.title} at ${job.company}`;
    const tailored = tailorResume(baseResume, job, context);
    const keywords = extractKeywords(jobDesc);
    const score = calculateRelevanceScore(jobDesc, tailored);

    log('INFO', `[AAKASH] Resume tailored - Score: ${score}%, Keywords: ${keywords.length}`);

    return {
      content: tailored,
      keywords,
      score,
      format: 'text',
    };
  } catch (error) {
    log('ERROR', `[AAKASH] Tailoring failed: ${error}`);
    throw error;
  }
}

export async function generateResumePDF(job: Job, resume: string): Promise<string> {
  const filename = `resume_${String(job.id)}_${job.company.toLowerCase()}_${Date.now()}.pdf`;
  const outputPath = path.join(OUTPUT_DIR, filename);

  log('INFO', `[AAKASH] Generating PDF: ${filename}`);

  const success = await generatePDF(resume, job, outputPath);

  if (!success) {
    throw new Error('PDF generation failed');
  }

  log('INFO', `[AAKASH] PDF generated: ${outputPath}`);
  return outputPath;
}

export async function generateResumeDocx(job: Job, resume: string): Promise<string> {
  const filename = `resume_${String(job.id)}_${job.company.toLowerCase()}_${Date.now()}.docx`;
  const outputPath = path.join(OUTPUT_DIR, filename);

  log('INFO', `[AAKASH] Generating DOCX: ${filename}`);

  const success = await generateDocx(resume, job, outputPath);

  if (!success) {
    throw new Error('DOCX generation failed');
  }

  log('INFO', `[AAKASH] DOCX generated: ${outputPath}`);
  return outputPath;
}

export async function generateFullResume(
  job: Job,
  format: 'pdf' | 'docx' | 'both' = 'pdf'
): Promise<{ pdf?: string; docx?: string; preview: string }> {
  log('INFO', `[AAKASH] Full resume generation for ${job.company} (${format})`);

  try {
    // Step 1: Tailor resume
    const tailored = await tailorResumeForJob(job);

    // Step 2: Generate files
    const results: { pdf?: string; docx?: string; preview: string } = {
      preview: tailored.content,
    };

    if (format === 'pdf' || format === 'both') {
      results.pdf = await generateResumePDF(job, tailored.content);
    }

    if (format === 'docx' || format === 'both') {
      results.docx = await generateResumeDocx(job, tailored.content);
    }

    log('INFO', `[AAKASH] Resume generation complete - Score: ${tailored.score}%`);
    return results;
  } catch (error) {
    log('ERROR', `[AAKASH] Generation failed: ${error}`);
    throw error;
  }
}

// Quick preview (text only)
export async function previewResume(job: Job): Promise<string> {
  const tailored = await tailorResumeForJob(job);
  return tailored.content;
}
