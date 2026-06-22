export type AgentRole = 'job_agent' | 'personal_assistant' | 'general';

export interface AgentConfig {
    name: string;
    provider: string;       // 'anthropic', 'openai', or 'opencode'
    model: string;           // e.g. 'sonnet', 'opus', 'gpt-5.3-codex'
    working_directory: string;
    system_prompt?: string;
    prompt_file?: string;
    // Role system
    role?: AgentRole;
    description?: string;
    specialty?: string;
    active?: boolean;
}

export type ReminderType = 'reminder' | 'follow_up' | 'daily_task' | 'note';
export type ReminderStatus = 'pending' | 'done' | 'snoozed' | 'cancelled';

export interface Reminder {
    id: string;
    type: ReminderType;
    title: string;
    description?: string;
    dueDate?: string;       // ISO date string (YYYY-MM-DD)
    priority?: 'low' | 'medium' | 'high' | 'critical';
    status: ReminderStatus;
    assignedAgent?: string; // agent id, defaults to personal_assistant agent
    createdAt: number;
    updatedAt: number;
}

export interface TeamConfig {
    name: string;
    agents: string[];
    leader_agent: string;
}

export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'done';

export interface Task {
    id: string;
    title: string;
    description: string;
    status: TaskStatus;
    assignee: string;       // agent or team id, empty = unassigned
    assigneeType: 'agent' | 'team' | '';
    projectId?: string;     // optional link to a Project
    priority?: 'low' | 'medium' | 'high' | 'critical';
    dueDate?: string;       // ISO date string
    createdAt: number;
    updatedAt: number;
}

export type ProjectStatus = 'planned' | 'active' | 'blocked' | 'review' | 'done';
export type Priority = 'low' | 'medium' | 'high' | 'critical';

export interface Project {
    id: string;
    name: string;
    description: string;
    status: ProjectStatus;
    owner: string;
    priority: Priority;
    dueDate?: string;       // ISO date string
    createdAt: number;
    updatedAt: number;
}

export interface ChainStep {
    agentId: string;
    response: string;
}

export interface Settings {
    workspace?: {
        path?: string;
        name?: string;
    };
    channels?: {
        enabled?: string[];
        discord?: { bot_token?: string };
        telegram?: { bot_token?: string };
        whatsapp?: {};
    };
    models?: {
        provider?: string; // 'anthropic', 'openai', or 'opencode'
        anthropic?: {
            model?: string;
        };
        openai?: {
            model?: string;
        };
        opencode?: {
            model?: string;
        };
    };
    agents?: Record<string, AgentConfig>;
    teams?: Record<string, TeamConfig>;
    monitoring?: {
        heartbeat_interval?: number;
    };
}

export interface MessageData {
    channel: string;
    sender: string;
    senderId?: string;
    message: string;
    timestamp: number;
    messageId: string;
    agent?: string; // optional: pre-routed agent id from channel client
    files?: string[];
    // Internal message fields (agent-to-agent)
    conversationId?: string; // links to parent conversation
    fromAgent?: string;      // which agent sent this internal message
}

export interface Conversation {
    id: string;
    channel: string;
    sender: string;
    originalMessage: string;
    messageId: string;
    pending: number;
    responses: ChainStep[];
    files: Set<string>;
    totalMessages: number;
    maxMessages: number;
    teamContext: { teamId: string; team: TeamConfig };
    startTime: number;
    // Track how many mentions each agent sent out (for inbox draining)
    outgoingMentions: Map<string, number>;
}

export interface ResponseData {
    channel: string;
    sender: string;
    message: string;
    originalMessage: string;
    timestamp: number;
    messageId: string;
    agent?: string; // which agent handled this
    files?: string[];
}

// Model name mapping
export const CLAUDE_MODEL_IDS: Record<string, string> = {
    'sonnet': 'claude-sonnet-4-5',
    'opus': 'claude-opus-4-6',
    'claude-sonnet-4-5': 'claude-sonnet-4-5',
    'claude-opus-4-6': 'claude-opus-4-6'
};

export const CODEX_MODEL_IDS: Record<string, string> = {
    'gpt-5.2': 'gpt-5.2',
    'gpt-5.3-codex': 'gpt-5.3-codex',
};

// OpenCode model IDs in provider/model format (passed via --model / -m flag).
// Falls back to the raw model string from settings if no mapping is found.
export const OPENCODE_MODEL_IDS: Record<string, string> = {
    'opencode/claude-opus-4-6': 'opencode/claude-opus-4-6',
    'opencode/claude-sonnet-4-5': 'opencode/claude-sonnet-4-5',
    'opencode/gemini-3-flash': 'opencode/gemini-3-flash',
    'opencode/gemini-3-pro': 'opencode/gemini-3-pro',
    'opencode/glm-5': 'opencode/glm-5',
    'opencode/kimi-k2.5': 'opencode/kimi-k2.5',
    'opencode/kimi-k2.5-free': 'opencode/kimi-k2.5-free',
    'opencode/minimax-m2.5': 'opencode/minimax-m2.5',
    'opencode/minimax-m2.5-free': 'opencode/minimax-m2.5-free',
    'anthropic/claude-opus-4-6': 'anthropic/claude-opus-4-6',
    'anthropic/claude-sonnet-4-5': 'anthropic/claude-sonnet-4-5',
    'openai/gpt-5.2': 'openai/gpt-5.2',
    'openai/gpt-5.3-codex': 'openai/gpt-5.3-codex',
    'openai/gpt-5.3-codex-spark': 'openai/gpt-5.3-codex-spark',
    // Shorthand aliases
    'sonnet': 'opencode/claude-sonnet-4-5',
    'opus': 'opencode/claude-opus-4-6',
};
