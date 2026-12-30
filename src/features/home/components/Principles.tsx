import { SectionShell } from "./Services";

const principles = [
  { k: "Code Quality", v: "PR review, linting, typed contracts, ≥80% meaningful test coverage." },
  { k: "Security Practices", v: "Threat modeling, OWASP-aligned reviews, secrets in vaults, scoped tokens." },
  { k: "Performance Metrics", v: "p95 latency budgets per endpoint. Web vitals enforced in CI." },
  { k: "Reliability", v: "Defined SLOs, error budgets, on-call rotations, blameless post-mortems." },
  { k: "Architecture Standards", v: "ADRs for every consequential decision. Boundaries explicit. Coupling intentional." },
  { k: "Operational Maturity", v: "Structured logs, traces, metrics. Dashboards for what matters, paging for what doesn't sleep." },
];

export function Principles() {
  return (
    <SectionShell
      id="principles"
      eyebrow="engineering principles"
      title={
        <>
          What we commit to,
          <br />
          <span className="text-ink-soft">in writing.</span>
        </>
      }
      lead="Instead of testimonials, here are the standards we hold ourselves to on every project."
    >
      <div className="overflow-hidden rounded-xl border border-line">
        {principles.map((p, i) => (
          <div
            key={p.k}
            className={`grid grid-cols-[auto_1fr] gap-6 bg-surface-elev px-6 py-5 transition-colors hover:bg-background ${
              i !== principles.length - 1 ? "border-b border-line" : ""
            }`}
          >
            <div className="flex flex-col items-start">
              <span className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
                /{String(i + 1).padStart(2, "0")}
              </span>
              <span className="mt-1 font-display text-base text-ink whitespace-nowrap">
                {p.k}
              </span>
            </div>
            <p className="text-sm leading-relaxed text-ink-soft md:pt-1">{p.v}</p>
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
