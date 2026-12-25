export interface DeviceRecord {
  device_id: string;
  owner_id: string;
  device_name: string;
  public_key: string;
  status: 'active' | 'revoked';
  session_id: string | null;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export interface DeviceContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}

export type DeviceOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface DeviceStore {
  close(): void;
  createPairingCode(record: {
    code_hash: string;
    owner_id: string;
    expires_at: string;
    created_at: string;
  }): void;
  consumePairingCode(input: {
    codeHash: string;
    ownerId: string;
    consumedAt: string;
  }): boolean;
  getPairingCode(
    codeHash: string,
    ownerId: string,
  ): {
    code_hash: string;
    owner_id: string;
    expires_at: string;
    consumed_at: string | null;
  } | null;
  getPairingCodeByHash(codeHash: string): {
    code_hash: string;
    owner_id: string;
    expires_at: string;
    consumed_at: string | null;
  } | null;
  createDevice(record: DeviceRecord): DeviceRecord;
  getDevice(deviceId: string, ownerId: string): DeviceRecord | null;
  getDeviceById(deviceId: string): DeviceRecord | null;
  listDevices(ownerId: string, limit?: number): DeviceRecord[];
  revokeDevice(deviceId: string, ownerId: string, revokedAt: string): DeviceRecord | null;
  touchDevice(deviceId: string, seenAt: string): void;
}
