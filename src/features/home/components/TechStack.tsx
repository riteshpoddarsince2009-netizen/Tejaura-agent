import { useState } from "react";
import { SectionShell } from "./Services";

type TechNode = {
  id: string;
  label: string;
  role: string;
  x: number;
  y: number;
  group: "frontend" | "backend" | "data" | "ops";
};

const techs: TechNode[] = [
  { id: "react", label: "React 19", role: "UI Library & Concurrent Mode", x: 18, y: 28, group: "frontend" },
  { id: "next", label: "Next.js", role: "Hybrid SSR / Edge Rendering", x: 32, y: 14, group: "frontend" },
  { id: "node", label: "Node.js", role: "Async Event-Loop Services", x: 52, y: 22, group: "backend" },
  { id: "java", label: "Java 21", role: "Enterprise JVM Runtime", x: 74, y: 15, group: "backend" },
  { id: "spring", label: "Spring Boot", role: "Mission-Critical Microservices", x: 84, y: 34, group: "backend" },
  { id: "rest", label: "REST & gRPC", role: "Typed Contract Protocol", x: 50, y: 50, group: "backend" },
  { id: "pg", label: "PostgreSQL", role: "ACID Relational Core & RLS", x: 24, y: 72, group: "data" },
  { id: "mongo", label: "MongoDB", role: "Flexible Document Store", x: 44, y: 82, group: "data" },
  { id: "mysql", label: "MySQL", role: "High-Throughput Relational DB", x: 66, y: 72, group: "data" },
  { id: "docker", label: "Docker", role: "Reproducible Containers", x: 86, y: 64, group: "ops" },
  { id: "git", label: "Git / CI", role: "Automated Verification Gates", x: 12, y: 52, group: "ops" },
];

const links: [string, string][] = [
  ["react", "next"],
  ["next", "node"],
  ["node", "rest"],
  ["java", "spring"],
  ["spring", "rest"],
  ["rest", "pg"],
  ["rest", "mongo"],
  ["rest", "mysql"],
  ["spring", "mysql"],
  ["docker", "spring"],
  ["docker", "node"],
  ["git", "react"],
  ["git", "java"],
];

export function TechStack() {
  const [active, setActive] = useState<string | null>("react");
  const [activeFilter, setActiveFilter] = useState<string>("all");

  const selectedNode = techs.find((t) => t.id === active) || techs[0];

  const filteredTechs = activeFilter === "all"
    ? techs
    : techs.filter((t) => t.group === activeFilter);

  return (
    <SectionShell
      id="stack"
      eyebrow="Technology Ecosystem"
      title={
        <>
          A connected stack,
          <br />
          <span className="text-ink-soft">not a checklist of logos.</span>
        </>
      }
      lead="Every technology earns its place. We engineer with tools that compose cleanly, scale predictably, and have robust ecosystems."
    >
      {/* Category Filter Controls */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {[
          { id: "all", label: "All Layers" },
          { id: "frontend", label: "Frontend" },
          { id: "backend", label: "Backend" },
          { id: "data", label: "Data Persistence" },
          { id: "ops", label: "DevSecOps" },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setActiveFilter(f.id)}
            className={`rounded-lg px-3.5 py-1.5 font-mono-tight text-xs font-medium transition-all ${
              activeFilter === f.id
                ? "bg-ink text-background shadow-soft"
                : "border border-line bg-surface text-ink-soft hover:text-ink hover:border-ink/30"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="relative aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-soft">
        <div className="absolute inset-0 grid-lines-bg opacity-30 pointer-events-none" />

        {/* Dynamic SVG Connections */}
        <svg
          viewBox="0 0 100 100"
          className="absolute inset-0 h-full w-full pointer-events-none select-none"
          preserveAspectRatio="none"
        >
          {links.map(([a, b], i) => {
            const A = techs.find((t) => t.id === a);
            const B = techs.find((t) => t.id === b);
            if (!A || !B) return null;

            const hot = active === a || active === b;
            return (
              <line
                key={i}
                x1={A.x}
                y1={A.y}
                x2={B.x}
                y2={B.y}
                stroke={hot ? "#64F55C" : "currentColor"}
                strokeOpacity={hot ? 0.95 : 0.14}
                strokeWidth={hot ? 0.45 : 0.22}
                vectorEffect="non-scaling-stroke"
                className="text-ink transition-colors"
              />
            );
          })}
        </svg>

        {/* Nodes */}
        {filteredTechs.map((t) => {
          const isActive = active === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActive(t.id)}
              onMouseEnter={() => setActive(t.id)}
              className="group absolute -translate-x-1/2 -translate-y-1/2 focus-visible:outline-none"
              style={{ left: `${t.x}%`, top: `${t.y}%` }}
              aria-label={`Inspect ${t.label}`}
            >
              <span
                className={`flex items-center justify-center rounded-full transition-all duration-300 ${
                  isActive ? "scale-125" : "scale-100"
                }`}
              >
                <span
                  className={`block h-3 w-3 rounded-full transition-all ${
                    isActive
                      ? "bg-accent shadow-glow scale-125 ring-2 ring-ink"
                      : "bg-ink/70 hover:bg-ink"
                  }`}
                />
              </span>

              <span
                className={`absolute left-1/2 top-full mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-line px-2 py-0.5 font-mono-tight text-[0.65rem] uppercase tracking-[0.14em] transition-all shadow-soft ${
                  isActive
                    ? "bg-ink text-background border-ink scale-105 z-20 font-bold"
                    : "bg-surface/90 text-ink-soft hover:text-ink z-10"
                }`}
              >
                {t.label}
              </span>
            </button>
          );
        })}

        {/* Selected Technology Live Inspector Bar */}
        <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 px-4 py-2.5 shadow-soft backdrop-blur-md">
          <div className="flex items-center gap-3">
            <span className="h-2 w-2 rounded-full bg-accent animate-pulse-glow" />
            <div>
              <span className="font-display text-sm font-bold text-ink mr-2">
                {selectedNode.label}
              </span>
              <span className="text-xs text-ink-soft hidden sm:inline">
                {selectedNode.role}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4 font-mono-tight text-[0.68rem] uppercase tracking-[0.15em] text-ink-soft">
            <span className="hidden md:inline">Tier: {selectedNode.group}</span>
            <span className="text-accent font-semibold">Active Node</span>
          </div>
        </div>
      </div>
    </SectionShell>
  );
}
