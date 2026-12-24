import { SectionShell } from "./Services";
import { CheckCircle2 } from "lucide-react";

const steps = [
  {
    step: "01",
    title: "Discovery & Problem Definition",
    desc: "We analyze technical constraints, user requirements, legacy bottlenecks, and define unambiguous success metrics before scoping architecture.",
    deliverable: "Technical Scope & Requirements Document",
  },
  {
    step: "02",
    title: "System Planning & Delivery Contract",
    desc: "Fixed milestones, risk matrices, and a transparent delivery contract that aligns stakeholders on deliverables and timeline boundaries.",
    deliverable: "Sprint Roadmap & Delivery Commitments",
  },
  {
    step: "03",
    title: "Architecture & Data Modeling",
    desc: "Entity-relationship diagrams, schema normalization, API contract schemas, and explicit failure-mode contingencies.",
    deliverable: "ADRs, Database Schemas & OpenAPI Specs",
  },
  {
    step: "04",
    title: "Full-Stack Development",
    desc: "Iterative sprint delivery, strict 100% typed contracts, modular UI components, and continuous integration unit testing on every PR.",
    deliverable: "Production-Ready Codebase & Component Library",
  },
  {
    step: "05",
    title: "Automated Testing & Security Gating",
    desc: "End-to-end user journey tests, synthetic load tests simulating 10x traffic, and automated OWASP vulnerability scanning.",
    deliverable: "Test Coverage Report & Security Audit Log",
  },
  {
    step: "06",
    title: "Zero-Downtime Deployment",
    desc: "Containerized deployments, blue-green or rolling canary releases, automated health check probes, and instant rollback triggers.",
    deliverable: "Automated CI/CD Pipeline & Live Environments",
  },
  {
    step: "07",
    title: "Observability & Ongoing Evolution",
    desc: "OpenTelemetry tracing, Grafana operational dashboards, error tracking budgets, and continuous roadmap iterations.",
    deliverable: "Live Telemetry Dashboards & Support SLA",
  },
];

export function Process() {
  return (
    <SectionShell
      id="process"
      eyebrow="Delivery Pipeline"
      title={
        <>
          A disciplined pipeline,
          <br />
          <span className="text-ink-soft">not a slideware roadmap.</span>
        </>
      }
      lead="Every engineering project moves through structured verification gates. Each stage has strict exit criteria before code advances."
    >
      <div className="relative border-l border-line pl-6 md:pl-8 space-y-8">
        {steps.map((s) => (
          <div key={s.step} className="group relative">
            {/* Step node indicator on the line */}
            <div className="absolute -left-[31px] md:-left-[39px] top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-surface border-2 border-line group-hover:border-accent group-hover:bg-accent transition-colors">
              <span className="h-1.5 w-1.5 rounded-full bg-ink group-hover:bg-ink" />
            </div>

            <div className="rounded-xl border border-line bg-surface p-6 shadow-soft transition-all hover:border-ink/40 hover:shadow-elev">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tight text-xs font-bold text-accent">
                  GATE / {s.step}
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono-tight text-[0.68rem] text-ink-soft uppercase tracking-[0.14em]">
                  <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                  <span>{s.deliverable}</span>
                </span>
              </div>

              <h3 className="mt-2 font-display text-xl font-bold text-ink">
                {s.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                {s.desc}
              </p>
            </div>
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
