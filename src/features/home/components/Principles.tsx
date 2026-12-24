import { SectionShell } from "./Services";

const principles = [
  {
    number: "01",
    label: "Code Quality as an Asset",
    statement: "Every commit passes static analysis, typed compiler checks, and automated unit tests. We enforce ≥80% test coverage on all critical business logic paths.",
  },
  {
    number: "02",
    label: "Security by Architecture",
    statement: "Threat modeling begins at schema inception. All API endpoints use strict parameter validation, scoped least-privilege tokens, and encrypted storage.",
  },
  {
    number: "03",
    label: "Strict Latency Budgets",
    statement: "We budget <150ms p95 latency on transactional endpoints and enforce Core Web Vitals directly within CI pull request gates.",
  },
  {
    number: "04",
    label: "Reliability & Defined SLOs",
    statement: "Clear service level objectives (99.95% uptime), transparent error budgets, automated alerting thresholds, and blameless post-incident reviews.",
  },
  {
    number: "05",
    label: "Architectural Decision Records",
    statement: "Every consequential architectural choice is codified in an ADR. System boundaries remain explicit and component coupling is strictly intentional.",
  },
  {
    number: "06",
    label: "Operational Observability",
    statement: "Structured JSON logging, distributed OpenTelemetry trace contexts, and actionable dashboards prioritize real user impact over noise.",
  },
];

export function Principles() {
  return (
    <SectionShell
      id="principles"
      eyebrow="Engineering Principles"
      title={
        <>
          What we commit to,
          <br />
          <span className="text-ink-soft">in writing.</span>
        </>
      }
      lead="Instead of generic marketing testimonials, here are the non-negotiable engineering standards we hold ourselves to on every project."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {principles.map((p) => (
          <div
            key={p.number}
            className="rounded-xl border border-line bg-surface p-6 shadow-soft transition-all hover:border-ink/40 hover:shadow-elev"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono-tight text-xs font-bold text-accent">
                {p.number}.
              </span>
              <span className="font-mono-tight text-[0.68rem] uppercase tracking-[0.2em] text-ink-soft">
                Standard
              </span>
            </div>

            <h3 className="mt-3 font-display text-lg font-bold text-ink">
              {p.label}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              {p.statement}
            </p>
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
