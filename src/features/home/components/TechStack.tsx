import { useState } from "react";
import { SectionShell } from "./Services";

type Tech = { id: string; label: string; x: number; y: number; group: "frontend" | "backend" | "data" | "ops" };

const techs: Tech[] = [
  { id: "react", label: "React", x: 18, y: 28, group: "frontend" },
  { id: "next", label: "Next.js", x: 30, y: 12, group: "frontend" },
  { id: "node", label: "Node.js", x: 52, y: 22, group: "backend" },
  { id: "java", label: "Java", x: 72, y: 14, group: "backend" },
  { id: "spring", label: "Spring Boot", x: 82, y: 32, group: "backend" },
  { id: "rest", label: "REST APIs", x: 50, y: 50, group: "backend" },
  { id: "pg", label: "PostgreSQL", x: 22, y: 70, group: "data" },
  { id: "mongo", label: "MongoDB", x: 42, y: 80, group: "data" },
  { id: "mysql", label: "MySQL", x: 64, y: 72, group: "data" },
  { id: "docker", label: "Docker", x: 84, y: 64, group: "ops" },
  { id: "git", label: "Git", x: 10, y: 52, group: "ops" },
];

const groupColor = {
  frontend: "from-accent",
  backend: "from-ink",
  data: "from-ink",
  ops: "from-accent",
};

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
  const [active, setActive] = useState<string | null>(null);

  return (
    <SectionShell
      id="stack"
      eyebrow="ecosystem"
      title={
        <>
          A connected stack,
          <br />
          <span className="text-ink-soft">not a checklist of logos.</span>
        </>
      }
      lead="Every technology earns its place. We pick tools that compose well and survive scale."
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-line bg-surface-elev p-2 shadow-soft">
        <div className="absolute inset-0 grid-lines-bg opacity-30" />
        <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" preserveAspectRatio="none">
          {links.map(([a, b], i) => {
            const A = techs.find((t) => t.id === a)!;
            const B = techs.find((t) => t.id === b)!;
            const hot = active && (active === a || active === b);
            return (
              <line
                key={i}
                x1={A.x}
                y1={A.y}
                x2={B.x}
                y2={B.y}
                stroke={hot ? "#64F55C" : "#2A3542"}
                strokeOpacity={hot ? 0.9 : 0.15}
                strokeWidth={hot ? 0.4 : 0.2}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>

        {techs.map((t) => {
          const isActive = active === t.id;
          return (
            <button
              key={t.id}
              onMouseEnter={() => setActive(t.id)}
              onMouseLeave={() => setActive(null)}
              className="group absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${t.x}%`, top: `${t.y}%` }}
            >
              <span
                className={`block rounded-full transition-all ${
                  isActive ? "scale-125" : "scale-100"
                }`}
              >
                <span
                  className={`block h-2.5 w-2.5 rounded-full bg-gradient-to-br to-transparent ${groupColor[t.group]} ${
                    isActive ? "shadow-glow" : ""
                  }`}
                />
              </span>
              <span
                className={`absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded border border-line bg-surface-elev px-2 py-0.5 font-mono-tight text-[0.6rem] uppercase tracking-[0.15em] transition-all ${
                  isActive ? "opacity-100 translate-y-0 text-ink" : "opacity-60 text-ink-soft"
                }`}
              >
                {t.label}
              </span>
            </button>
          );
        })}

        {/* corner readout */}
        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between border-t border-line bg-surface-elev/80 px-3 py-2 font-mono-tight text-[0.6rem] uppercase tracking-[0.18em] text-ink-soft backdrop-blur">
          <span>nodes · {techs.length}</span>
          <span>edges · {links.length}</span>
          <span className="text-accent">{active ? `→ ${active}` : "hover_to_inspect"}</span>
        </div>
      </div>
    </SectionShell>
  );
}
