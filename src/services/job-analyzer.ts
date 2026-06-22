import { log } from '../lib/logging';

/**
 * Job Analyzer
 * Deep analysis of jobs, matching, and recommendations
 */

export interface JobAnalysis {
  jobId: string;
  title: string;
  company: string;
  whyGoodFit: string[];
  concerns: string[];
  recommendations: string[];
  matchScore: number;
  keywordMatches: string[];
  comparisonWith?: {
    jobId: string;
    title: string;
    betterFor: string;
  };
}

export class JobAnalyzer {
  analyzeJob(job: any, userProfile?: string): JobAnalysis {
    const whyGoodFit: string[] = [];
    const concerns: string[] = [];
    const recommendations: string[] = [];
    const keywordMatches: string[] = [];

    // Analyze scores
    if (job.fit_score >= 90) {
      whyGoodFit.push('Excellent fit score (≥90%)');
      keywordMatches.push('fit_score');
    }

    if (job.ats_score >= 95) {
      whyGoodFit.push('Outstanding ATS match');
      keywordMatches.push('ats_score');
    }

    if (job.truthfulness_score >= 95) {
      whyGoodFit.push('Perfect resume truthfulness alignment');
      keywordMatches.push('truthfulness_score');
    }

    if (job.hm_score >= 90) {
      whyGoodFit.push('Hiring manager approval likely');
      keywordMatches.push('hm_score');
    }

    // Identify concerns
    if (job.fit_score < 85) {
      concerns.push('Fit score below optimal range');
    }

    if (job.ats_score < 90) {
      concerns.push('ATS score could be improved');
    }

    if (job.recruiter_score < 85) {
      concerns.push('Recruiter clarity could be better');
    }

    // Recommendations
    if (job.fit_score >= 85 && job.ats_score >= 90) {
      recommendations.push('✅ Strong candidate - Apply immediately');
    }

    if (job.hm_score < 85) {
      recommendations.push('Consider enhancing technical accomplishments in resume');
    }

    if (job.fit_score < 80) {
      recommendations.push('May want to wait for better matches');
    } else {
      recommendations.push('This role aligns well with your background');
    }

    return {
      jobId: job.id,
      title: job.title,
      company: job.company,
      whyGoodFit,
      concerns,
      recommendations,
      matchScore: Math.round((job.fit_score + job.ats_score + job.hm_score) / 3),
      keywordMatches,
    };
  }

  compareJobs(job1: any, job2: any): { better: string; reasons: string[] } {
    const score1 = job1.fit_score + job1.ats_score + job1.hm_score;
    const score2 = job2.fit_score + job2.ats_score + job2.hm_score;

    const reasons: string[] = [];

    if (job1.fit_score > job2.fit_score) {
      reasons.push(`Better fit score: ${job1.fit_score}% vs ${job2.fit_score}%`);
    }

    if (job1.ats_score > job2.ats_score) {
      reasons.push(`Better ATS match: ${job1.ats_score}% vs ${job2.ats_score}%`);
    }

    if (job1.hm_score > job2.hm_score) {
      reasons.push(`Better HM appeal: ${job1.hm_score}% vs ${job2.hm_score}%`);
    }

    if (job1.company.toLowerCase().includes('ai')) {
      reasons.push('Job 1 has AI focus');
    }

    const better = score1 > score2 ? job1.title : job2.title;

    return { better, reasons };
  }

  searchJobs(jobs: any[], query: string): any[] {
    const q = query.toLowerCase();
    return jobs.filter((job) => {
      return (
        job.title.toLowerCase().includes(q) ||
        job.company.toLowerCase().includes(q) ||
        job.location?.toLowerCase().includes(q) ||
        (job.description && job.description.toLowerCase().includes(q))
      );
    });
  }

  filterJobs(
    jobs: any[],
    options: {
      minScore?: number;
      maxScore?: number;
      company?: string;
      keyword?: string;
    }
  ): any[] {
    let filtered = jobs;

    if (options.minScore !== undefined) {
      filtered = filtered.filter((j) => j.fit_score >= options.minScore!);
    }

    if (options.maxScore !== undefined) {
      filtered = filtered.filter((j) => j.fit_score <= options.maxScore!);
    }

    if (options.company) {
      filtered = filtered.filter((j) =>
        j.company.toLowerCase().includes(options.company!.toLowerCase())
      );
    }

    if (options.keyword) {
      const keywords = options.keyword.split(',').map((k) => k.trim().toLowerCase());
      filtered = filtered.filter((j) => {
        const title = j.title.toLowerCase();
        return keywords.some((k) => title.includes(k));
      });
    }

    return filtered;
  }

  getTrending(jobs: any[]): { company: string; count: number }[] {
    const companies: Record<string, number> = {};

    jobs.forEach((job) => {
      companies[job.company] = (companies[job.company] || 0) + 1;
    });

    return Object.entries(companies)
      .map(([company, count]) => ({ company, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }

  getRecommendations(jobs: any[]): any[] {
    return jobs
      .filter(
        (j) =>
          j.fit_score >= 85 && j.ats_score >= 90 && j.hm_score >= 85 && j.recruiter_score >= 85
      )
      .sort(
        (a, b) =>
          b.fit_score + b.ats_score + b.hm_score - (a.fit_score + a.ats_score + a.hm_score)
      )
      .slice(0, 3);
  }
}

export const analyzer = new JobAnalyzer();
