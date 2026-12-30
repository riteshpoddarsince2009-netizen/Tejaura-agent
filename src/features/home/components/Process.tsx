import { SectionShell } from "./Services";

const steps = [
  { k: "01", t: "Discovery", d: "Understand the problem space, users, constraints, and success metrics." },
  { k: "02", t: "Planning", d: "Scope, milestones, risks, and a delivery contract everyone signs." },
  { k: "03", t: "Architecture", d: "System design, data models, integration boundaries, failure modes." },
  { k: "04", t: "Development", d: "Iterative builds, code review, design system, continuous integration." },
  { k: "05", t: "Testing", d: "Unit, integration, load, and security testing — automated and gated." },
  { k: "06", t: "Deployment", d: "Zero-downtime releases, feature flags, observability from day one." },
  { k: "07", t: "Support", d: "SLAs, monitoring, on-call, and ongoing iteration toward your roadmap." },
];

export function Process() {
  return (
    <SectionShell
      id="process"
      eyebrow="how we ship"
      title={
        <>
          A delivery pipeline,
          <br />
          <span className="text-ink-soft">not a slideware roadmap.</span>
        </>
      }
      lead="Every project moves through these stages. Each one has a defined exit criteria."
    >
      <ol className="relative">
        <div
          className="absolute left-[1.4rem] top-3 bottom-3 w-px bg-line md:left-1/2 md:-translate-x-px"
          aria-hidden
        />
        {steps.map((s, i) => (
          <li
            key={s.k}
            className={`relative grid grid-cols-[3rem_1fr] gap-4 py-5 md:grid-cols-2 md:gap-8 ${
              i % 2 === 0 ? "" : "md:text-right"
            }`}
          >
            <div className={`relative ${i % 2 === 0 ? "md:order-1" : "md:order-2"}`}>
              <span className="absolute left-5 top-2 z-10 grid h-3 w-3 -translate-x-1/2 place-items-center rounded-full bg-accent ring-4 ring-background md:left-1/2 md:translate-x-[calc(-50%+0.5px)]" />
              <div className={`pl-12 md:pl-0 ${i % 2 === 0 ? "md:pr-12" : "md:pl-12"}`}>
                <div className="font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-ink-soft">
                  step / {s.k}
                </div>
                <h3 className="mt-1 font-display text-2xl text-ink">{s.t}</h3>
                <p className="mt-2 text-sm text-ink-soft">{s.d}</p>
              </div>
            </div>
            <div className={`hidden md:block ${i % 2 === 0 ? "md:order-2" : "md:order-1"}`} />
          </li>
        ))}
      </ol>
    </SectionShell>
  );
}
