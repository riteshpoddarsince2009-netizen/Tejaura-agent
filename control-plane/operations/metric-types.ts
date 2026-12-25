export const METRIC_QUALITIES = [
  'measured',
  'estimated',
  'unknown',
  'not-connected',
] as const;
export type MetricQuality = (typeof METRIC_QUALITIES)[number];

export const METRIC_DIRECTIONS = ['up', 'down', 'flat'] as const;
export type MetricDirection = (typeof METRIC_DIRECTIONS)[number];

export interface MetricDefinitionRecord {
  metric_id: string;
  owner_id: string;
  key: string;
  name: string;
  unit: string;
  description: string;
  source: string;
  window: string;
  direction: MetricDirection;
  created_at: string;
  updated_at: string;
}

export interface MetricSampleRecord {
  sample_id: string;
  metric_id: string;
  owner_id: string;
  value: number;
  sample_window: string;
  source: string;
  quality: MetricQuality;
  recorded_at: string;
  created_at: string;
}

export interface MetricStore {
  close(): void;
  upsertDefinition(definition: MetricDefinitionRecord): MetricDefinitionRecord;
  getDefinition(ownerId: string, key: string): MetricDefinitionRecord | null;
  listDefinitions(ownerId: string): MetricDefinitionRecord[];
  recordSample(sample: MetricSampleRecord): MetricSampleRecord;
  listSamples(params: {
    ownerId: string;
    metricId?: string;
    since?: string;
    limit?: number;
  }): MetricSampleRecord[];
}
