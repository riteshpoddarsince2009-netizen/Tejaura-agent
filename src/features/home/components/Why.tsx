import { SectionShell } from "./Services";

const pillars = [
  {
    title: "Production-Grade Architecture",
    body: "Systems designed with failure modes, observability, and operational ergonomics from day one.",
    visual: <ArchVisual />,
  },
  {
    title: "Scalable Systems",
    body: "Horizontal scaling, stateless services, and data partitioning baked into the foundation.",
    visual: <ScaleVisual />,
  },
  {
    title: "Performance-First Design",
    body: "Latency budgets, payload audits, and rendering strategies decided before the first commit.",
    visual: <PerfVisual />,
  },
  {
    title: "Security-Focused Development",
    body: "Threat modeling, least privilege, secrets hygiene, and dependency posture — not optional.",
    visual: <SecVisual />,
  },
  {
    title: "Clean, Maintainable Code",
    body: "Code your team can read in two years. Conventions, tests, and reviews enforce it.",
    visual: <CodeVisual />,
  },
  {
    title: "Reliable Delivery",
    body: "Continuous deployment, feature flags, and zero-downtime migrations as default behavior.",
    visual: <DeployVisual />,
  },
];

export function Why() {
  return (
    <SectionShell
      id="why"
      eyebrow="why tejaura"
      title={
        <>
          Engineering excellence,
          <br />
          <span className="text-ink-soft">measured in production.</span>
        </>
      }
      lead="What we optimize for: software that runs well, scales well, and ages well."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {pillars.map((p, i) => (
          <article
            key={p.title}
            className="group relative overflow-hidden rounded-lg border border-line bg-surface-elev p-5 transition-all hover:-translate-y-0.5 hover:border-ink/30 hover:shadow-elev"
            style={{ animationDelay: `${i * 0.05}s` }}
          >
            <div className="flex h-20 items-center justify-start text-ink">
              {p.visual}
            </div>
            <h3 className="mt-5 font-display text-base text-ink">{p.title}</h3>
            <p className="mt-2 text-sm text-ink-soft">{p.body}</p>
          </article>
        ))}
      </div>
    </SectionShell>
  );
}

/* ─── micro-visuals (pure SVG) ─── */

function ArchVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full">
      {[0, 1, 2].map((i) => (
        <rect key={i} x={4 + i * 26} y="6" width="20" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1" />
      ))}
      {[0, 1, 2].map((i) => (
        <rect key={i} x={4 + i * 26} y="32" width="20" height="12" rx="2" fill={i === 1 ? "#64F55C" : "none"} stroke="currentColor" strokeWidth="1" />
      ))}
      {[0, 1, 2].map((i) => (
        <line key={i} x1={14 + i * 26} y1="18" x2={14 + i * 26} y2="32" stroke="currentColor" strokeWidth="0.6" strokeDasharray="2 2" />
      ))}
    </svg>
  );
}

function ScaleVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full">
      {[8, 14, 22, 32, 44].map((h, i) => (
        <rect key={i} x={6 + i * 14} y={42 - h} width="10" height={h} fill="currentColor" opacity={0.2 + i * 0.15} />
      ))}
      <line x1="4" y1="42" x2="76" y2="42" stroke="#64F55C" strokeWidth="1" />
    </svg>
  );
}

function PerfVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full">
      <path d="M4 38 L18 30 L28 34 L40 18 L52 24 L64 10 L76 14" stroke="#64F55C" strokeWidth="1.6" fill="none" />
      <path d="M4 38 L18 30 L28 34 L40 18 L52 24 L64 10 L76 14 L76 46 L4 46 Z" fill="#64F55C" opacity="0.1" />
      <circle cx="64" cy="10" r="2" fill="#64F55C" />
    </svg>
  );
}

function SecVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full">
      <path d="M40 6 L58 14 L58 28 C58 36 50 42 40 44 C30 42 22 36 22 28 L22 14 Z" fill="none" stroke="currentColor" strokeWidth="1" />
      <path d="M32 26 L38 32 L48 20" stroke="#64F55C" strokeWidth="1.8" fill="none" />
    </svg>
  );
}

function CodeVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full">
      <rect x="4" y="4" width="72" height="42" rx="2" fill="none" stroke="currentColor" strokeWidth="1" />
      <line x1="10" y1="14" x2="40" y2="14" stroke="currentColor" strokeWidth="1.4" />
      <line x1="14" y1="22" x2="50" y2="22" stroke="#64F55C" strokeWidth="1.4" />
      <line x1="14" y1="30" x2="38" y2="30" stroke="currentColor" strokeWidth="1.4" opacity="0.5" />
      <line x1="10" y1="38" x2="46" y2="38" stroke="currentColor" strokeWidth="1.4" opacity="0.5" />
    </svg>
  );
}

function DeployVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full">
      <circle cx="14" cy="25" r="4" fill="currentColor" />
      <circle cx="40" cy="25" r="4" fill="currentColor" />
      <circle cx="66" cy="25" r="4" fill="#64F55C" />
      <line x1="18" y1="25" x2="36" y2="25" stroke="currentColor" strokeWidth="1" />
      <line x1="44" y1="25" x2="62" y2="25" stroke="#64F55C" strokeWidth="1.4" />
      <text x="58" y="14" fontFamily="ui-monospace, monospace" fontSize="6" fill="#64F55C">v4127</text>
    </svg>
  );
}
