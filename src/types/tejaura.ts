export type AgentRole = "architect" | "coder" | "reviewer" | "tester" | "security";

export type AgentTrace = {
  id: string;
  role: AgentRole;
  title: string;
  status: "pending" | "running" | "completed" | "failed";
  output: string;
  timestamp: string;
  durationMs?: number;
};

export type Message = {
  id: string;
  sender: "owner" | "tejaura" | "agent";
  agentRole?: AgentRole;
  content: string;
  timestamp: string;
  traces?: AgentTrace[];
  requiresApproval?: boolean;
  approvalStatus?: "pending" | "approved" | "rejected";
};

export type ChatThread = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  status: "active" | "completed" | "paused";
};

export type ModelProvider = "gemini" | "local";

export type ModelConfig = {
  provider: ModelProvider;
  apiKey: string;
  modelName: string;
  temperature: number;
};

export type EvidenceItem = {
  id: string;
  title: string;
  type: "code" | "metric" | "test" | "security";
  content: string;
  timestamp: string;
};
