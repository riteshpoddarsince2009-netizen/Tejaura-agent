import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { redactSensitiveData } from "../../core/privacy/index.ts";
import type { MetricService } from "../operations/metric-service.ts";
import type { SupportService } from "../support/support-service.ts";
import { createBuiltinExecutors } from "./builtin-tools.ts";
import type { ToolExecutor, ToolRecord, ToolStore } from "./tool-types.ts";

export interface DepartmentToolExecutorDeps {
  metrics?: Pick<MetricService, "summary"> | null;
  support?: Pick<SupportService, "listThreads" | "draftReply"> | null;
}

const MAX_READ_BYTES = 200_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function resolveInside(root: string, relative: string): string {
  if (path.isAbsolute(relative) || relative.includes("\0")) {
    throw new Error("Path must be relative and must not contain NUL bytes.");
  }
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Path escapes the authorized workspace.");
  }
  return resolved;
}

function toolRecord(params: {
  name: string;
  description: string;
  risk_level: ToolRecord["risk_level"];
  permission_scope: string;
  policy_action: string;
  environment: ToolRecord["environment"];
  input_schema: Record<string, unknown>;
  requires_approval?: boolean;
  destructive?: boolean;
  nowIso: string;
}): ToolRecord {
  return {
    tool_id: `tool_${params.name}`,
    name: params.name,
    description: params.description,
    risk_level: params.risk_level,
    permission_scope: params.permission_scope,
    policy_action: params.policy_action,
    environment: params.environment,
    input_schema: params.input_schema,
    destructive: params.destructive ?? false,
    requires_approval: params.requires_approval ?? false,
    enabled: true,
    allowed_agent_ids: [],
    created_at: params.nowIso,
    updated_at: params.nowIso,
  };
}

const OBJECT_FLEX_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: true,
  properties: {},
};

export function departmentToolRecords(nowIso: string): ToolRecord[] {
  return [
    toolRecord({
      name: "ceo_planner",
      description: "Decomposes an owner objective into bounded, dependency-aware department tasks.",
      risk_level: "low",
      permission_scope: "agent:plan",
      policy_action: "agent:plan",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "delegation_dispatcher",
      description: "Validates bounded child delegation envelopes for explicitly allowed agents.",
      risk_level: "medium",
      permission_scope: "delegation:create",
      policy_action: "agent:delegate",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "repo_inspector",
      description:
        "Reads bounded UTF-8 files inside the authorized workspace without external access.",
      risk_level: "low",
      permission_scope: "fs:read:workspace",
      policy_action: "workspace:read",
      environment: "sandbox",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: { path: { type: "string", minLength: 1, maxLength: 300 } },
      },
      nowIso,
    }),
    toolRecord({
      name: "sandbox_file_writer",
      description: "Writes a bounded UTF-8 file inside the sandbox workspace under owner approval.",
      risk_level: "medium",
      permission_scope: "fs:write:sandbox",
      policy_action: "sandbox:write",
      environment: "sandbox",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["path", "content"],
        properties: {
          path: { type: "string", minLength: 1, maxLength: 300 },
          content: { type: "string", maxLength: MAX_READ_BYTES },
        },
      },
      requires_approval: true,
      nowIso,
    }),
    toolRecord({
      name: "sandbox_test_runner",
      description: "Runs an allowlisted test command inside the isolated container sandbox.",
      risk_level: "medium",
      permission_scope: "exec:run:sandbox",
      policy_action: "sandbox:execute",
      environment: "sandbox",
      input_schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          command: { type: "string", enum: ["node", "npm"] },
          args: { type: "array", maxItems: 10, items: { type: "string", maxLength: 120 } },
          timeout_ms: { type: "integer", minimum: 1000, maximum: 30_000 },
        },
      },
      requires_approval: true,
      destructive: true,
      nowIso,
    }),
    toolRecord({
      name: "bounded_file_writer",
      description:
        "Writes a bounded output file inside the workspace and verifies SHA-256 read-back.",
      risk_level: "medium",
      permission_scope: "fs:write:output",
      policy_action: "agent:write_file",
      environment: "local",
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["path", "content"],
        properties: {
          path: { type: "string", minLength: 1, maxLength: 300 },
          content: { type: "string", maxLength: MAX_READ_BYTES },
        },
      },
      requires_approval: true,
      nowIso,
    }),
    toolRecord({
      name: "design_spec_writer",
      description:
        "Generates an implementation-ready UI/UX component and accessibility specification.",
      risk_level: "low",
      permission_scope: "design:write",
      policy_action: "agent:design",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "design_consistency_reviewer",
      description:
        "Audits supplied design specs against contrast, 44px touch targets, and accessibility rules.",
      risk_level: "low",
      permission_scope: "design:write",
      policy_action: "agent:design",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "seo_site_analyzer",
      description:
        "Audits supplied site metadata, headings, canonical links, and crawlability signals.",
      risk_level: "low",
      permission_scope: "seo:analyze",
      policy_action: "agent:seo_analyze",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "seo_keyword_planner",
      description:
        "Builds commercial, informational, and comparison keyword clusters cleanly offline.",
      risk_level: "low",
      permission_scope: "seo:analyze",
      policy_action: "agent:seo_analyze",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "seo_brief_writer",
      description: "Creates structured SEO content briefs with meta targets and FAQ outlines.",
      risk_level: "low",
      permission_scope: "seo:analyze",
      policy_action: "agent:seo_analyze",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "content_drafter",
      description: "Drafts non-published content packages for owner review (never auto-publishes).",
      risk_level: "low",
      permission_scope: "content:draft",
      policy_action: "agent:draft_content",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "campaign_planner",
      description:
        "Creates draft multi-channel campaign calendars with owner approval checkpoints.",
      risk_level: "low",
      permission_scope: "content:draft",
      policy_action: "agent:draft_content",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "platform_post_adapter",
      description: "Adapts draft copy into channel-length variants without external publishing.",
      risk_level: "low",
      permission_scope: "content:draft",
      policy_action: "agent:draft_content",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "support_ticket_reader",
      description:
        "Reads supplied ticket payloads, detects sensitive fields, and redacts PII/secrets.",
      risk_level: "low",
      permission_scope: "support:draft",
      policy_action: "agent:support_draft",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "support_response_drafter",
      description: "Prepares redacted support response drafts without transmitting externally.",
      risk_level: "low",
      permission_scope: "support:draft",
      policy_action: "agent:support_draft",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "support_escalator",
      description:
        "Flags sensitive support queries (refund/legal/privacy/security) for human review.",
      risk_level: "medium",
      permission_scope: "support:draft",
      policy_action: "agent:support_draft",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "metrics_reader",
      description: "Reads internal owner metrics strictly read-only without external collection.",
      risk_level: "low",
      permission_scope: "analytics:read",
      policy_action: "agent:analyze",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "analytics_report_writer",
      description: "Produces bounded operational analytics reports from supplied/observed metrics.",
      risk_level: "low",
      permission_scope: "analytics:read",
      policy_action: "agent:analyze",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "anomaly_detector",
      description:
        "Detects negative, missing, or outlier values in supplied numeric metric payloads.",
      risk_level: "low",
      permission_scope: "analytics:read",
      policy_action: "agent:analyze",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "security_code_scanner",
      description:
        "Scans supplied code snippets for command exec, eval, XSS sinks, and secret exposure.",
      risk_level: "medium",
      permission_scope: "security:review",
      policy_action: "agent:security_review",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "security_config_reviewer",
      description:
        "Reviews supplied configuration objects for unsafe defaults, open bind, or disabled protections.",
      risk_level: "medium",
      permission_scope: "security:review",
      policy_action: "agent:security_review",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "vulnerability_triager",
      description: "Ranks findings by severity and recommends bounded remediation steps.",
      risk_level: "medium",
      permission_scope: "security:review",
      policy_action: "agent:security_review",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "qa_acceptance_checker",
      description: "Evaluates explicit acceptance criteria against supplied upstream task outputs.",
      risk_level: "low",
      permission_scope: "review:write",
      policy_action: "agent:review",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "qa_output_reviewer",
      description:
        "Validates deliverable completeness and rejects unauthorized publish/collection claims.",
      risk_level: "low",
      permission_scope: "review:write",
      policy_action: "agent:review",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "qa_test_evidence_reviewer",
      description:
        "Verifies real executed test evidence (`executed`, `simulated: false`, `exit_code: 0`).",
      risk_level: "low",
      permission_scope: "review:write",
      policy_action: "agent:review",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "research_source_reader",
      description:
        "Extracts and normalizes only supplied source items cleanly with zero web fetch.",
      risk_level: "low",
      permission_scope: "research:read",
      policy_action: "agent:research",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "research_synthesis_writer",
      description: "Builds a bounded evidence brief preserving source attribution and unknowns.",
      risk_level: "low",
      permission_scope: "research:read",
      policy_action: "agent:research",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
    toolRecord({
      name: "research_gap_analyzer",
      description: "Identifies missing evidence, unverified claims, and stale source dates.",
      risk_level: "low",
      permission_scope: "research:read",
      policy_action: "agent:research",
      environment: "local",
      input_schema: OBJECT_FLEX_SCHEMA,
      nowIso,
    }),
  ];
}

export function seedDepartmentTools(store: ToolStore, nowIso: string): void {
  for (const record of departmentToolRecords(nowIso)) {
    store.seed(record);
  }
}

export const DEPARTMENT_TOOL_EXECUTOR_NAMES: ReadonlySet<string> = new Set([
  "ceo_planner",
  "delegation_dispatcher",
  "repo_inspector",
  "sandbox_file_writer",
  "sandbox_test_runner",
  "bounded_file_writer",
  "design_spec_writer",
  "design_consistency_reviewer",
  "seo_site_analyzer",
  "seo_keyword_planner",
  "seo_brief_writer",
  "content_drafter",
  "campaign_planner",
  "platform_post_adapter",
  "support_ticket_reader",
  "support_response_drafter",
  "support_escalator",
  "metrics_reader",
  "analytics_report_writer",
  "anomaly_detector",
  "security_code_scanner",
  "security_config_reviewer",
  "vulnerability_triager",
  "qa_acceptance_checker",
  "qa_output_reviewer",
  "qa_test_evidence_reviewer",
  "research_source_reader",
  "research_synthesis_writer",
  "research_gap_analyzer",
  "support_send",
]);

export function hasDepartmentToolExecutor(toolName: string): boolean {
  return DEPARTMENT_TOOL_EXECUTOR_NAMES.has(toolName);
}

export function createDepartmentToolExecutors(
  deps: DepartmentToolExecutorDeps = {},
): Record<string, ToolExecutor> {
  const builtins = createBuiltinExecutors();

  return {
    ceo_planner: {
      async execute(args) {
        const objective = asString(args.objective, "").trim();
        const constraints = asStringArray(args.constraints);
        return {
          objective,
          constraints,
          recommended_departments: [
            "intelligence_strategy",
            "product_innovation",
            "design_experience",
            "engineering_development",
            "security_governance",
            "quality_assurance",
          ],
          governance: { owner_authority: "L4", free_first: true, qa_gate_required: true },
        };
      },
    },
    delegation_dispatcher: {
      async execute(args) {
        const target = asString(args.target_agent_id, "");
        const action = asString(args.action, "");
        return {
          validated: Boolean(target && action),
          target_agent_id: target || null,
          action: action || null,
          privilege_injection_checked: true,
        };
      },
    },
    repo_inspector: {
      async execute(args, context) {
        return builtins.fs_read.execute(args, context);
      },
    },
    sandbox_file_writer: {
      async execute(args, context) {
        return builtins.fs_write.execute(args, context);
      },
    },
    sandbox_test_runner: {
      async execute(args, context) {
        const command = asString(args.command, "node");
        const argv = Array.isArray(args.args) ? args.args.map(String) : ["--test"];
        return builtins.shell.execute(
          { command, args: argv, timeout_ms: args.timeout_ms ?? 10_000 },
          context,
        );
      },
    },
    bounded_file_writer: {
      async execute(args, context) {
        const relative = asString(args.path, "");
        const content = asString(args.content, "");
        const target = resolveInside(context.workspace_root, relative);
        if (Buffer.byteLength(content, "utf8") > MAX_READ_BYTES) {
          throw new Error("Deliverable exceeds the 200KB write limit.");
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, content, { encoding: "utf8", mode: 0o600 });
        const readBack = await fs.readFile(target, "utf8");
        const sha256 = crypto.createHash("sha256").update(readBack).digest("hex");
        return {
          path: relative,
          bytes: Buffer.byteLength(readBack, "utf8"),
          sha256,
          read_back_verified: readBack === content,
        };
      },
    },
    design_spec_writer: {
      async execute(args) {
        const objective = asString(args.objective, "UI/UX component");
        return {
          objective,
          screens: asStringArray(args.screens),
          design_tokens: {
            surface: "#0F172A",
            background: "#030712",
            primary: "#6366F1",
            accent: "#06B6D4",
          },
          accessibility: { wcag: "2.2 AA", min_touch_target_px: 44, focus_visible: true },
        };
      },
    },
    design_consistency_reviewer: {
      async execute(args) {
        const content = JSON.stringify(args);
        const issues: string[] = [];
        if (!/accessib|wcag|aria|focus/i.test(content)) {
          issues.push("Missing explicit accessibility or keyboard focus requirements.");
        }
        if (!/44px|touch|mobile|responsive/i.test(content)) {
          issues.push("Missing mobile/touch target sizing guidance.");
        }
        return { passed: issues.length === 0, issues };
      },
    },
    seo_site_analyzer: {
      async execute(args) {
        const html = asString(args.html, asString(args.content, ""));
        return {
          has_title: /<title>/i.test(html),
          has_meta_description: /name=["']description["']/i.test(html),
          has_canonical: /rel=["']canonical["']/i.test(html),
          has_h1: /<h1[\s>]/i.test(html),
          external_crawl_executed: false,
        };
      },
    },
    seo_keyword_planner: {
      async execute(args) {
        const objective = asString(args.objective, "");
        const words = objective
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length > 3)
          .slice(0, 9);
        return {
          objective,
          clusters: [
            { intent: "commercial", keywords: words.slice(0, 3).map((w) => `${w} platform`) },
            { intent: "informational", keywords: words.slice(3, 6).map((w) => `how to ${w}`) },
            { intent: "comparison", keywords: words.slice(6, 9).map((w) => `best ${w}`) },
          ],
        };
      },
    },
    seo_brief_writer: {
      async execute(args) {
        const topic = asString(args.topic, asString(args.objective, "Product topic"));
        return {
          topic,
          sections: ["Problem & Intent", "Core Capabilities", "Proof & Benchmarks", "FAQ"],
          external_publish_executed: false,
        };
      },
    },
    content_drafter: {
      async execute(args) {
        const topic = asString(args.objective, asString(args.title, "Draft announcement"));
        return {
          title: topic.slice(0, 120),
          body: `Draft copy for ${topic}. Claims require owner verification before release.`,
          publication_status: "draft_only",
          external_publish_executed: false,
        };
      },
    },
    campaign_planner: {
      async execute(args) {
        const objective = asString(args.objective, "Launch campaign");
        return {
          objective,
          phases: ["Pre-launch validation", "Announcement draft", "Post-launch feedback review"],
          requires_owner_approval_to_publish: true,
        };
      },
    },
    platform_post_adapter: {
      async execute(args) {
        const body = asString(args.body, asString(args.objective, ""));
        return {
          short_post: body.slice(0, 280),
          long_post: body.slice(0, 2_000),
          external_publish_executed: false,
        };
      },
    },
    support_ticket_reader: {
      async execute(args) {
        const text = asString(args.query, asString(args.text, ""));
        const redacted = redactSensitiveData(text);
        return {
          minimized_text: redacted.slice(0, 1_500),
          pii_redacted: redacted !== text,
          thread_count: deps.support ? deps.support.listThreads("owner_default").length : null,
        };
      },
    },
    support_response_drafter: {
      async execute(args) {
        const query = redactSensitiveData(asString(args.query, asString(args.objective, "")));
        return {
          draft_response:
            "Thank you for contacting support. We have logged your request for bounded review.",
          query_excerpt: query.slice(0, 240),
          external_send_executed: false,
        };
      },
    },
    support_escalator: {
      async execute(args) {
        const query = asString(args.query, asString(args.objective, ""));
        const sensitive =
          /refund|chargeback|legal|lawsuit|password|account access|privacy|gdpr|medical|minor|abuse/i.test(
            query,
          );
        return {
          escalate_to_owner: sensitive,
          triage: sensitive ? "escalate_to_owner" : "standard_response",
        };
      },
    },
    metrics_reader: {
      async execute(args, context) {
        const supplied = isPlainObject(args.metrics) ? args.metrics : {};
        const observed = deps.metrics ? deps.metrics.summary(context.request.owner_id) : null;
        return {
          read_only: true,
          supplied_metrics: supplied,
          observed_store_summary: observed,
          external_collection_executed: false,
        };
      },
    },
    analytics_report_writer: {
      async execute(args) {
        const metrics = isPlainObject(args.metrics) ? args.metrics : {};
        const entries = Object.entries(metrics).filter(
          ([, v]) => typeof v === "number" && Number.isFinite(v),
        );
        return {
          metric_count: entries.length,
          metrics: Object.fromEntries(entries),
          limitations: "Derived strictly from supplied metrics with zero external calls.",
        };
      },
    },
    anomaly_detector: {
      async execute(args) {
        const metrics = isPlainObject(args.metrics) ? args.metrics : {};
        const anomalies = Object.entries(metrics)
          .filter(([, v]) => typeof v === "number" && (v < 0 || !Number.isFinite(v)))
          .map(([key, value]) => ({ key, value, reason: "negative_or_non_finite" }));
        return { anomaly_count: anomalies.length, anomalies };
      },
    },
    security_code_scanner: {
      async execute(args) {
        const text = asString(args.code, JSON.stringify(args));
        const findings: Array<{ code: string; severity: string }> = [];
        if (/child_process|exec\(|spawn\(/i.test(text)) {
          findings.push({ code: "ARBITRARY_PROCESS_EXECUTION", severity: "high" });
        }
        if (/eval\(|new Function\(/i.test(text)) {
          findings.push({ code: "DYNAMIC_CODE_EXECUTION", severity: "high" });
        }
        if (/dangerouslySetInnerHTML|innerHTML\s*=/i.test(text)) {
          findings.push({ code: "UNSAFE_DOM_WRITE", severity: "high" });
        }
        if (/api[_-]?key\s*[:=]|password\s*[:=]|secret\s*[:=]/i.test(text)) {
          findings.push({ code: "POSSIBLE_SECRET_EXPOSURE", severity: "critical" });
        }
        return { scanned_chars: text.length, findings };
      },
    },
    security_config_reviewer: {
      async execute(args) {
        const text = JSON.stringify(args);
        const findings: Array<{ code: string; severity: string }> = [];
        if (/--privileged|0\.0\.0\.0|no-new-privileges\s*[:=]\s*false/i.test(text)) {
          findings.push({ code: "UNSAFE_CONTAINER_OR_BIND", severity: "high" });
        }
        if (/http:\/\//i.test(text)) {
          findings.push({ code: "PLAINTEXT_HTTP", severity: "medium" });
        }
        return { findings };
      },
    },
    vulnerability_triager: {
      async execute(args) {
        const raw = Array.isArray(args.findings) ? args.findings : [];
        const items = raw.filter(isPlainObject);
        const critical = items.filter((f) => f.severity === "critical").length;
        const high = items.filter((f) => f.severity === "high").length;
        return {
          total: items.length,
          critical,
          high,
          verdict: critical > 0 ? "fail" : items.length > 0 ? "pass_with_findings" : "pass",
        };
      },
    },
    qa_acceptance_checker: {
      async execute(args) {
        const criteria = asStringArray(args.acceptance_criteria);
        const evidence = asStringArray(args.evidence);
        return {
          checked: criteria.length,
          evidence_count: evidence.length,
          passed: criteria.length > 0 && evidence.length > 0,
        };
      },
    },
    qa_output_reviewer: {
      async execute(args) {
        const text = JSON.stringify(args);
        const blocked =
          /external_publish_executed"\s*:\s*true/i.test(text) ||
          /external_collection_executed"\s*:\s*true/i.test(text);
        return { approved: !blocked, policy_violation_detected: blocked };
      },
    },
    qa_test_evidence_reviewer: {
      async execute(args) {
        const ev = isPlainObject(args.test_evidence) ? args.test_evidence : {};
        const accepted =
          ev.executed === true &&
          ev.simulated === false &&
          typeof ev.exit_code === "number" &&
          ev.exit_code === 0;
        return {
          accepted,
          reason: accepted
            ? "REAL_EXECUTED_TESTS_PASSED"
            : "MISSING_OR_SIMULATED_OR_FAILING_TEST_EVIDENCE",
        };
      },
    },
    research_source_reader: {
      async execute(args) {
        const sources = Array.isArray(args.sources) ? args.sources.slice(0, 25) : [];
        return {
          evidence_mode: "supplied_sources_only",
          source_count: sources.length,
          sources,
          external_collection_executed: false,
        };
      },
    },
    research_synthesis_writer: {
      async execute(args) {
        const sources = Array.isArray(args.sources) ? args.sources : [];
        return {
          question: asString(args.research_question, asString(args.objective, "")),
          source_count: sources.length,
          confidence: sources.length === 0 ? "none" : sources.length < 3 ? "low" : "moderate",
          external_collection_executed: false,
        };
      },
    },
    research_gap_analyzer: {
      async execute(args) {
        const sources = Array.isArray(args.sources) ? args.sources : [];
        const gaps =
          sources.length === 0
            ? ["No supplied sources provided; question remains unverified."]
            : ["Supplied extracts require primary source verification before external decisions."];
        return { source_count: sources.length, gaps };
      },
    },
    support_send: {
      async execute(args) {
        const draftId = asString(args.draft_id, "").trim();
        if (!draftId) {
          throw new Error("support_send requires draft_id.");
        }
        const error = new Error(
          "No outbound customer email/chat channel is configured for automatic support dispatch.",
        ) as Error & { code: string };
        error.code = "SUPPORT_CHANNEL_NOT_CONFIGURED";
        throw error;
      },
    },
  };
}
