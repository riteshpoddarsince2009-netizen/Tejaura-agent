export const CONNECTORS = ["telegram", "discord", "voice"] as const;
export type ConnectorKind = (typeof CONNECTORS)[number];

export interface ConnectorBindingRecord {
  binding_id: string;
  owner_id: string;
  connector: ConnectorKind;
  external_chat_id: string;
  status: "active" | "revoked";
  binding_code_hash: string | null;
  binding_code_used: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConnectorStore {
  close(): void;
  createBinding(binding: ConnectorBindingRecord): ConnectorBindingRecord;
  getBinding(connector: ConnectorKind, externalChatId: string): ConnectorBindingRecord | null;
  listBindings(ownerId: string): ConnectorBindingRecord[];
  revokeBinding(
    connector: ConnectorKind,
    externalChatId: string,
    updatedAt: string,
  ): ConnectorBindingRecord | null;
}

export interface ConnectorDispatchInput {
  owner_id: string;
  connector: ConnectorKind;
  external_chat_id: string;
  text: string;
  correlation_id: string;
}

export interface ConnectorDispatchResult {
  reply: string;
  status: "ok" | "needs_owner_input" | "approval_required" | "denied" | "error";
  run_id?: string;
  approval_id?: string;
}

export type ConnectorDispatcher = (
  input: ConnectorDispatchInput,
) => Promise<ConnectorDispatchResult>;
