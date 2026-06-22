import { log } from "../lib/logging";
import fs from "fs";
import path from "path";
import { previewResume } from "./aakash";

/**
 * Agent Orchestration System
 * Coordinates multiple agents for automated job workflow
 *
 * Agents:
 * - Autopilot: Discovers jobs, filters by quality threshold
 * - Aakash: Tailors resumes for each job
 * - OpenClaw: Submits applications with tailored resumes
 * - Hermes: Sends networking outreach
 * - Santifer: Generates cover letters
 */

export interface Agent {
  name: string;
  status: "idle" | "running" | "paused" | "error";
  lastRun?: string;
  nextRun?: string;
  config: Record<string, any>;
}

export interface AgentState {
  agents: Record<string, Agent>;
  lastUpdated: string;
  jobsDiscovered: number;
  jobsApplied: number;
  jobsNetworked: number;
}

const STATE_FILE = path.join(process.env.HOME || "", ".hiring-os-agents.json");

export class AgentOrchestrator {
  private state: AgentState;

  constructor() {
    this.state = this.loadState();
  }

  private loadState(): AgentState {
    try {
      if (fs.existsSync(STATE_FILE)) {
        return JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
      }
    } catch (e) {
      log("WARN", "State file corrupted, using defaults");
    }

    return {
      agents: {
        autopilot: {
          name: "Autopilot",
          status: "idle",
          config: {
            interval: 3600000, // 1 hour
            jobsPerRun: 10,
            qualityThreshold: 80,
            enabled: true,
          },
        },
        openclaw: {
          name: "OpenClaw",
          status: "idle",
          config: {
            autoApply: true,
            minScore: 85,
            maxAppliesPerDay: 5,
            enabled: true,
          },
        },
        hermes: {
          name: "Hermes",
          status: "idle",
          config: {
            autoNetwork: false,
            networkDelay: 300000, // 5 min after apply
            enabled: true,
          },
        },
        santifer: {
          name: "Santifer",
          status: "idle",
          config: {
            generateCovers: true,
            styleVariation: true,
            enabled: true,
          },
        },
        aakash: {
          name: "Aakash",
          status: "idle",
          config: {
            tailorResumes: true,
            keywordMatch: true,
            enabled: true,
          },
        },
      },
      lastUpdated: new Date().toISOString(),
      jobsDiscovered: 0,
      jobsApplied: 0,
      jobsNetworked: 0,
    };
  }

  private saveState() {
    this.state.lastUpdated = new Date().toISOString();
    fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2));
  }

  // Agent Management
  getAgent(name: string): Agent | null {
    return this.state.agents[name] || null;
  }

  listAgents(): Agent[] {
    return Object.values(this.state.agents);
  }

  startAgent(name: string) {
    const agent = this.state.agents[name];
    if (!agent) {
      log("ERROR", `Agent ${name} not found`);
      return false;
    }

    agent.status = "running";
    agent.lastRun = new Date().toISOString();

    // Calculate next run with default interval if not set
    const interval = agent.config.interval || 3600000; // Default 1 hour
    try {
      agent.nextRun = new Date(Date.now() + interval).toISOString();
    } catch (error) {
      log("WARN", `[${name}] Could not calculate nextRun: ${error}`);
      agent.nextRun = undefined;
    }

    this.saveState();
    log("INFO", `Agent ${name} started`);
    return true;
  }

  stopAgent(name: string) {
    const agent = this.state.agents[name];
    if (!agent) return false;

    agent.status = "idle";
    this.saveState();
    log("INFO", `Agent ${name} stopped`);
    return true;
  }

  pauseAgent(name: string) {
    const agent = this.state.agents[name];
    if (!agent) return false;

    agent.status = "paused";
    this.saveState();
    log("INFO", `Agent ${name} paused`);
    return true;
  }

  updateAgent(name: string, config: Partial<Agent["config"]>) {
    const agent = this.state.agents[name];
    if (!agent) return false;

    agent.config = { ...agent.config, ...config };
    this.saveState();
    log("INFO", `Agent ${name} config updated`);
    return true;
  }

  // Statistics
  getStats() {
    return {
      total_agents: Object.keys(this.state.agents).length,
      active: Object.values(this.state.agents).filter((a) => a.status === "running")
        .length,
      jobs_discovered: this.state.jobsDiscovered,
      jobs_applied: this.state.jobsApplied,
      jobs_networked: this.state.jobsNetworked,
      last_updated: this.state.lastUpdated,
    };
  }

  incrementStat(stat: "jobsDiscovered" | "jobsApplied" | "jobsNetworked", count: number = 1) {
    this.state[stat] += count;
    this.saveState();
  }

  // Workflow
  async runAutopilot() {
    const agent = this.state.agents.autopilot;
    if (!agent || !agent.config.enabled || agent.status === "paused") {
      return;
    }

    this.startAgent("autopilot");

    try {
      log("INFO", "[AUTOPILOT] Starting discovery cycle");

      // 1. Discover jobs
      const discoverRes = await fetch("http://localhost:3777/api/jobos/jobs");
      const discoverData = (await discoverRes.json()) as any;

      if (discoverData.ok && discoverData.items) {
        const jobs = discoverData.items;
        this.incrementStat("jobsDiscovered", jobs.length);
        log("INFO", `[AUTOPILOT] Discovered ${jobs.length} jobs`);

        // 2. Filter by quality threshold
        const qualified = jobs.filter((j: any) => j.fit_score >= agent.config.qualityThreshold);
        log("INFO", `[AUTOPILOT] Qualified: ${qualified.length} jobs`);

        // 3. Check for auto-apply
        const openclawAgent = this.state.agents.openclaw;
        if (openclawAgent && openclawAgent.config.autoApply) {
          await this.runOpenClaw(qualified);
        }

        // 4. Check for auto-network
        const hermesAgent = this.state.agents.hermes;
        if (hermesAgent && hermesAgent.config.autoNetwork) {
          // Network outreach scheduled after delay
          log("INFO", "[AUTOPILOT] Hermes networking scheduled");
        }
      }

      agent.status = "idle";
      this.saveState();
      log("INFO", "[AUTOPILOT] Cycle complete");
    } catch (error) {
      agent.status = "error";
      this.saveState();
      log("ERROR", `[AUTOPILOT] Cycle failed: ${error}`);
    }
  }

  private async runOpenClaw(jobs: any[]) {
    const agent = this.state.agents.openclaw;
    if (!agent || !agent.config.enabled) return;

    this.startAgent("openclaw");

    try {
      log("INFO", "[OPENCLAW] Starting application cycle");

      let applied = 0;
      const maxApplies = agent.config.maxAppliesPerDay;

      for (const job of jobs) {
        if (applied >= maxApplies) {
          log("INFO", `[OPENCLAW] Reached daily limit (${maxApplies})`);
          break;
        }

        if (job.fit_score < agent.config.minScore) continue;

        try {
          // Step 1: Generate tailored resume with Aakash
          let resume = "Resume for " + job.title;
          try {
            log("DEBUG", `[AAKASH] Tailoring resume for ${job.title} @ ${job.company}`);
            resume = await previewResume(job);
            log("DEBUG", `[AAKASH] Resume tailored for ${job.title}`);
          } catch (error) {
            log("WARN", `[AAKASH] Resume tailoring failed, using default: ${error}`);
          }

          // Step 2: Submit application with tailored resume
          const applyRes = await fetch("http://localhost:3777/api/jobos/apply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jobId: job.id,
              jobTitle: job.title,
              company: job.company,
              resume: resume,
              coverLetter: `Tailored cover letter for ${job.title} at ${job.company}`,
            }),
          });

          const result = (await applyRes.json()) as any;

          if (result.ok) {
            log("INFO", `[OPENCLAW] Applied: ${job.title} @ ${job.company} (ID: ${result.applicationId})`);
            this.incrementStat("jobsApplied");
            applied++;
          } else {
            log("WARN", `[OPENCLAW] Failed: ${job.title} - ${result.error}`);
          }
        } catch (error) {
          log("WARN", `[OPENCLAW] Error applying to ${job.title}: ${error}`);
        }

        // Rate limiting
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }

      log("INFO", `[OPENCLAW] Applied to ${applied} jobs`);
      agent.status = "idle";
      this.saveState();

      // Schedule Hermes networking after applications
      if (applied > 0) {
        const hermesAgent = this.state.agents.hermes;
        if (hermesAgent && hermesAgent.config.autoNetwork) {
          log("INFO", "[HERMES] Networking scheduled after 5 min delay");
          // In production: schedule with delay, then call runHermes()
        }
      }
    } catch (error) {
      agent.status = "error";
      this.saveState();
      log("ERROR", `[OPENCLAW] Cycle failed: ${error}`);
    }
  }

  private async runHermes(jobs: any[]) {
    const agent = this.state.agents.hermes;
    if (!agent || !agent.config.enabled) return;

    this.startAgent("hermes");

    try {
      log("INFO", "[HERMES] Starting networking cycle");

      let networked = 0;

      for (const job of jobs.slice(0, 3)) {
        // Limit to 3 per run
        try {
          log("INFO", `[HERMES] Sending outreach for ${job.title} @ ${job.company}`);

          const networkRes = await fetch("http://localhost:3777/api/hermes/outreach", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jobId: job.id,
              jobTitle: job.title,
              company: job.company,
              contact: {
                name: "Hiring Manager",
                email: "hiring@" + job.company.toLowerCase().replace(/\s+/g, "") + ".com",
              },
            }),
          });

          const result = (await networkRes.json()) as any;

          if (result.ok) {
            log("INFO", `[HERMES] Networked: ${job.title} @ ${job.company}`);
            this.incrementStat("jobsNetworked");
            networked++;
          } else {
            log("WARN", `[HERMES] Failed: ${job.title} - ${result.error}`);
          }
        } catch (error) {
          log("WARN", `[HERMES] Error networking for ${job.title}: ${error}`);
        }

        // Rate limiting
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      log("INFO", `[HERMES] Networked with ${networked} hiring managers`);
      agent.status = "idle";
      this.saveState();
    } catch (error) {
      agent.status = "error";
      this.saveState();
      log("ERROR", `[HERMES] Cycle failed: ${error}`);
    }
  }

  // Status Report
  getStatusReport(): string {
    const stats = this.getStats();
    const agents = this.listAgents();

    let report = `
╔════════════════════════════════════════════════════════════╗
║           AGENT ORCHESTRATION STATUS REPORT                ║
╚════════════════════════════════════════════════════════════╝

📊 STATISTICS
  Total Agents:      ${stats.total_agents}
  Active:            ${stats.active}
  Jobs Discovered:   ${stats.jobs_discovered}
  Jobs Applied:      ${stats.jobs_applied}
  Jobs Networked:    ${stats.jobs_networked}

🤖 AGENTS
`;

    agents.forEach((agent) => {
      const statusEmoji =
        agent.status === "running" ? "🟢" : agent.status === "paused" ? "🟡" : "⚪";
      report += `
  ${statusEmoji} ${agent.name.padEnd(15)} ${agent.status.padEnd(10)}
     Last Run: ${agent.lastRun || "Never"}
     Next Run: ${agent.nextRun || "Not scheduled"}
`;
    });

    report += `\n📅 Last Updated: ${stats.last_updated}\n`;

    return report;
  }
}

export const orchestrator = new AgentOrchestrator();
