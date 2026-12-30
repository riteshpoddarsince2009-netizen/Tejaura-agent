import crypto from "node:crypto";

import type {
  MetricDefinitionRecord,
  MetricQuality,
  MetricSampleRecord,
  MetricStore,
} from "./metric-types.ts";

export const DEFAULT_METRIC_DEFINITIONS: Array<
  Omit<MetricDefinitionRecord, "metric_id" | "owner_id" | "created_at" | "updated_at">
> = [
  {
    key: "revenue",
    name: "Revenue",
    unit: "currency_minor_unit",
    description: "Owner-confirmed revenue for the metric window.",
    source: "manual",
    window: "30d",
    direction: "up",
  },
  {
    key: "cost",
    name: "Operating cost",
    unit: "currency_minor_unit",
    description: "Owner-confirmed operating cost for the metric window.",
    source: "manual",
    window: "30d",
    direction: "down",
  },
  {
    key: "content_shipped",
    name: "Content shipped",
    unit: "count",
    description: "Published content items in the metric window.",
    source: "platform",
    window: "7d",
    direction: "up",
  },
  {
    key: "qualified_leads",
    name: "Qualified leads",
    unit: "count",
    description: "Leads the owner has qualified in the metric window.",
    source: "manual",
    window: "30d",
    direction: "up",
  },
  {
    key: "support_response_minutes",
    name: "Support first response",
    unit: "minutes",
    description: "Median first-response time for support threads.",
    source: "platform",
    window: "7d",
    direction: "down",
  },
  {
    key: "approval_turnaround_minutes",
    name: "Approval turnaround",
    unit: "minutes",
    description: "Median time from approval request to owner decision.",
    source: "platform",
    window: "7d",
    direction: "down",
  },
  {
    key: "uptime_percent",
    name: "Service uptime",
    unit: "percent",
    description: "Measured uptime for owner-facing services.",
    source: "platform",
    window: "7d",
    direction: "up",
  },
];

export interface MetricContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export interface MetricSummaryItem {
  definition: MetricDefinitionRecord;
  latest: MetricSampleRecord | null;
  previous: MetricSampleRecord | null;
  delta: number | null;
  status: "measured" | "estimated" | "unknown" | "not-connected";
}

export class MetricService {
  private readonly store: MetricStore;
  private readonly clock: () => Date;

  constructor(options: { store: MetricStore; clock?: () => Date }) {
    this.store = options.store;
    this.clock = options.clock ?? (() => new Date());
  }

  ensureDefaults(ownerId: string): MetricDefinitionRecord[] {
    const now = this.clock().toISOString();
    for (const definition of DEFAULT_METRIC_DEFINITIONS) {
      this.store.upsertDefinition({
        ...definition,
        metric_id: `metric_${definition.key}`,
        owner_id: ownerId,
        created_at: now,
        updated_at: now,
      });
    }
    return this.store.listDefinitions(ownerId);
  }

  define(
    ctx: MetricContext,
    input: {
      key: string;
      name: string;
      unit: string;
      description: string;
      source: string;
      window: string;
      direction: "up" | "down" | "flat";
    },
  ): { ok: true; definition: MetricDefinitionRecord } | { ok: false; code: string; error: string } {
    const key = input.key.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(key)) {
      return {
        ok: false,
        code: "INVALID_METRIC_KEY",
        error: "Metric key must be a lowercase slug.",
      };
    }
    if (!input.unit.trim() || !input.window.trim() || !input.source.trim()) {
      return {
        ok: false,
        code: "INVALID_METRIC_DEFINITION",
        error: "Unit, window, and source are required.",
      };
    }
    const now = this.clock().toISOString();
    const definition = this.store.upsertDefinition({
      metric_id: `metric_${key}`,
      owner_id: ctx.owner_id,
      key,
      name: input.name.trim(),
      unit: input.unit.trim(),
      description: input.description.trim(),
      source: input.source.trim(),
      window: input.window.trim(),
      direction: input.direction,
      created_at: now,
      updated_at: now,
    });
    return { ok: true, definition };
  }

  record(
    ctx: MetricContext,
    input: {
      key: string;
      value: number;
      sample_window?: string;
      source: string;
      quality: MetricQuality;
      recorded_at?: string;
    },
  ): { ok: true; sample: MetricSampleRecord } | { ok: false; code: string; error: string } {
    this.ensureDefaults(ctx.owner_id);
    const definition = this.store.getDefinition(ctx.owner_id, input.key);
    if (!definition) {
      return { ok: false, code: "UNKNOWN_METRIC", error: `Metric "${input.key}" is not defined.` };
    }
    if (!Number.isFinite(input.value)) {
      return { ok: false, code: "INVALID_METRIC_VALUE", error: "Metric value must be finite." };
    }
    if (!input.source.trim()) {
      return {
        ok: false,
        code: "SOURCE_REQUIRED",
        error: "Every metric sample needs a named source.",
      };
    }
    if (
      input.quality === "measured" &&
      /^(unknown|not-connected|none|placeholder)$/i.test(input.source.trim())
    ) {
      return {
        ok: false,
        code: "MEASURED_REQUIRES_SOURCE",
        error: "Measured metrics require a real named source.",
      };
    }
    const now = this.clock().toISOString();
    const sample = this.store.recordSample({
      sample_id: `sample_${crypto.randomUUID()}`,
      metric_id: definition.metric_id,
      owner_id: ctx.owner_id,
      value: input.value,
      sample_window: input.sample_window ?? definition.window,
      source: input.source.trim(),
      quality: input.quality,
      recorded_at: input.recorded_at ?? now,
      created_at: now,
    });
    return { ok: true, sample };
  }

  recordNotConnected(ctx: MetricContext, key: string, source = "not-connected") {
    return this.record(ctx, {
      key,
      value: 0,
      source,
      quality: "not-connected",
    });
  }

  summary(ownerId: string): MetricSummaryItem[] {
    const definitions = this.ensureDefaults(ownerId);
    return definitions.map((definition) => {
      const samples = this.store.listSamples({
        ownerId,
        metricId: definition.metric_id,
        limit: 2,
      });
      const latest = samples[0] ?? null;
      const previous = samples[1] ?? null;
      return {
        definition,
        latest,
        previous,
        delta: latest && previous ? latest.value - previous.value : null,
        status: latest?.quality ?? "unknown",
      };
    });
  }

  missingMetrics(ownerId: string): string[] {
    return this.summary(ownerId)
      .filter(
        (item) =>
          !item.latest ||
          item.latest.quality === "not-connected" ||
          item.latest.quality === "unknown",
      )
      .map((item) => item.definition.key);
  }
}
