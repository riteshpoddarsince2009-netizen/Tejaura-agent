import { SectionShell } from "./Services";

const pillars = [
  {
    number: "01",
    title: "Architecture-First Design",
    body: "We document systems, boundaries, and trade-offs before writing code. You get concrete system specifications, data models, and Architectural Decision Records.",
    visual: <ArchVisual />,
  },
  {
    number: "02",
    title: "Measured Scale & Load Testing",
    body: "We don't guess if software scales—we simulate 10x peak traffic in staging using automated load probes, identifying bottlenecks before your users do.",
    visual: <ScaleVisual />,
  },
  {
    number: "03",
    title: "Strict Latency Budgets",
    body: "Every endpoint and query is budgeted against p95 latency targets (<150ms). We eliminate unnecessary round-trips, N+1 query locks, and bloated payloads.",
    visual: <PerfVisual />,
  },
  {
    number: "04",
    title: "Defense-in-Depth Security",
    body: "OWASP-aligned engineering standards, zero-trust token scoping, rate limiting at edge, and encrypted storage protect your data at rest and in transit.",
    visual: <SecVisual />,
  },
  {
    number: "05",
    title: "Zero-Debt Code Standards",
    body: "100% TypeScript typed contracts, automated lint rules, PR reviews, and deterministic schemas prevent codebase rot from ever creeping in.",
    visual: <CodeVisual />,
  },
  {
    number: "06",
    title: "Automated Continuous Delivery",
    body: "Automated CI/CD pipelines, containerized rollouts, health probes, and zero-downtime database migrations make releases completely boring.",
    visual: <DeployVisual />,
  },
];

export function Why() {
  return (
    <SectionShell
      id="why"
      eyebrow="Engineering Rigor"
      title={
        <>
          Engineering excellence,
          <br />
          <span className="text-ink-soft">measured in production.</span>
        </>
      }
      lead="What we optimize for: software that runs predictably, scales without friction, and ages cleanly over years."
    >
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {pillars.map((p) => (
          <article
            key={p.title}
            className="group relative overflow-hidden rounded-xl border border-line bg-surface p-6 transition-all hover:-translate-y-1 hover:border-ink/40 hover:shadow-elev"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono-tight text-xs font-semibold text-ink-soft">
                {p.number}.
              </span>
              <div className="h-14 w-24 text-ink transition-transform group-hover:scale-105">
                {p.visual}
              </div>
            </div>

            <h3 className="mt-4 font-display text-lg font-bold text-ink">
              {p.title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              {p.body}
            </p>
          </article>
        ))}
      </div>
    </SectionShell>
  );
}

/* ─── Vector Micro-Visuals ─── */
function ArchVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full w-full">
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={4 + i * 26}
          y="6"
          width="20"
          height="12"
          rx="3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      ))}
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={4 + i * 26}
          y="32"
          width="20"
          height="12"
          rx="3"
          fill={i === 1 ? "#64F55C" : "none"}
          stroke="currentColor"
          strokeWidth="1.2"
        />
      ))}
      {[0, 1, 2].map((i) => (
        <line
          key={i}
          x1={14 + i * 26}
          y1="18"
          x2={14 + i * 26}
          y2="32"
          stroke="currentColor"
          strokeWidth="0.8"
          strokeDasharray="2 2"
        />
      ))}
    </svg>
  );
}

function ScaleVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full w-full">
      {[8, 14, 22, 32, 42].map((h, i) => (
        <rect
          key={i}
          x={6 + i * 14}
          y={44 - h}
          width="10"
          height={h}
          rx="2"
          fill="currentColor"
          opacity={0.25 + i * 0.15}
        />
      ))}
      <line x1="4" y1="44" x2="76" y2="44" stroke="#64F55C" strokeWidth="1.5" />
    </svg>
  );
}

function PerfVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full w-full">
      <path
        d="M4 38 L18 30 L28 34 L40 18 L52 24 L64 10 L76 14"
        stroke="#64F55C"
        strokeWidth="2"
        fill="none"
      />
      <path
        d="M4 38 L18 30 L28 34 L40 18 L52 24 L64 10 L76 14 L76 46 L4 46 Z"
        fill="#64F55C"
        opacity="0.12"
      />
      <circle cx="64" cy="10" r="2.5" fill="#64F55C" />
    </svg>
  );
}

function SecVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full w-full">
      <path
        d="M40 6 L60 14 L60 28 C60 37 50 43 40 45 C30 43 20 37 20 28 L20 14 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M32 26 L38 32 L48 20"
        stroke="#64F55C"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function CodeVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full w-full">
      <rect
        x="4"
        y="4"
        width="72"
        height="42"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <line x1="10" y1="14" x2="40" y2="14" stroke="currentColor" strokeWidth="1.5" />
      <line x1="14" y1="22" x2="52" y2="22" stroke="#64F55C" strokeWidth="1.5" />
      <line x1="14" y1="30" x2="38" y2="30" stroke="currentColor" strokeWidth="1.5" opacity="0.4" />
      <line x1="10" y1="38" x2="46" y2="38" stroke="currentColor" strokeWidth="1.5" opacity="0.4" />
    </svg>
  );
}

function DeployVisual() {
  return (
    <svg viewBox="0 0 80 50" className="h-full w-full">
      <circle cx="14" cy="25" r="4.5" fill="currentColor" opacity="0.4" />
      <circle cx="40" cy="25" r="4.5" fill="currentColor" opacity="0.7" />
      <circle cx="66" cy="25" r="5" fill="#64F55C" />
      <line x1="19" y1="25" x2="35" y2="25" stroke="currentColor" strokeWidth="1.2" />
      <line x1="45" y1="25" x2="61" y2="25" stroke="#64F55C" strokeWidth="1.6" />
      <text
        x="56"
        y="14"
        fontFamily="var(--font-mono)"
        fontSize="7"
        fill="#64F55C"
        fontWeight="bold"
      >
        PROD
      </text>
    </svg>
  );
}
