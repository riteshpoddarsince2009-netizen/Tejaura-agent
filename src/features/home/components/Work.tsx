import { useState } from "react";
import { SectionShell } from "./Services";

const projects = [
  {
    id: "jeerai",
    name: "JeerAI",
    tag: "Intelligent assistant platform",
    problem: "Knowledge workers losing hours stitching together LLM tools, prompts, and context across siloed apps.",
    architecture: "Stateless inference gateway + vector-store + RAG pipeline with provider-agnostic routing.",
    challenges: ["Cost control across providers", "Context window strategy", "Streaming + cancellation", "Eval & guardrails"],
    implementation: "Edge-routed streaming responses with persistent context windows and a provider abstraction layer for failover.",
    stack: ["Next.js", "Node.js", "Postgres (pgvector)", "Redis", "Edge functions"],
    features: ["Multi-provider routing", "Persistent context", "Streaming UI", "Usage telemetry"],
    decisions: "Chose pgvector over a dedicated vector DB to avoid operational sprawl and keep transactional integrity.",
  },
  {
    id: "jpp",
    name: "J++",
    tag: "Java tooling & developer accelerator",
    problem: "Enterprise Java teams spending sprints on boilerplate that could be templated, linted, and auto-generated.",
    architecture: "Plugin host + ASM-backed code transformer + Spring Boot starters with opinionated defaults.",
    challenges: ["JVM startup overhead", "Backwards compatibility", "Plugin sandboxing", "IDE integrations"],
    implementation: "Modular SPI with hot-swappable plugins and a CLI driver that compiles in under 1.2 seconds cold.",
    stack: ["Java 21", "Spring Boot", "ASM", "Gradle", "Docker"],
    features: ["Code scaffolding", "Lint rules", "Migration helpers", "CI gates"],
    decisions: "Adopted SPI plugin model instead of an OSGi runtime to keep the surface area small for teams.",
  },
  {
    id: "shortify",
    name: "Shortify",
    tag: "URL & link intelligence platform",
    problem: "Marketing teams needed shortlinks with audit trails, geo-aware routing, and per-link analytics.",
    architecture: "Edge cache with stateless redirect workers; events streamed to an analytics pipeline.",
    challenges: ["Sub-30ms p95 redirects", "Bot filtering", "Custom domain TLS", "Click fraud detection"],
    implementation: "Redirect workers run at edge with a globally replicated KV; analytics are written async via queue.",
    stack: ["Node.js", "Postgres", "Redis", "Edge KV", "Docker"],
    features: ["Custom domains", "Geo routing", "Real-time analytics", "QR + UTM tooling"],
    decisions: "Separated the redirect path from the analytics path to keep p95 latency below 30ms.",
  },
  {
    id: "imaginoid",
    name: "Imaginoid",
    tag: "Generative imaging workspace",
    problem: "Designers juggling 6+ AI image tools, none of which retained project state, references, or iteration history.",
    architecture: "Workspace service + object-store-backed asset pipeline + model adapter layer.",
    challenges: ["Large file transfers", "Versioned asset graphs", "Model output variance", "Collaborative cursors"],
    implementation: "Resumable uploads, content-addressed storage, and an undo graph that survives sessions.",
    stack: ["React", "Node.js", "MongoDB", "S3-compatible store", "Docker"],
    features: ["Reference boards", "Version graph", "Collaborative editing", "Export pipelines"],
    decisions: "Content-addressed storage made versioning, dedup, and rollback essentially free.",
  },
];

export function Work() {
  const [open, setOpen] = useState<string>(projects[0].id);

  return (
    <SectionShell
      id="work"
      eyebrow="case studies"
      title={
        <>
          Engineering case
          <br />
          <span className="text-ink-soft">studies, not screenshots.</span>
        </>
      }
      lead="Each project is a system we designed, built, and shipped. Read how, not just what."
    >
      <div className="space-y-3">
        {projects.map((p, i) => {
          const isOpen = open === p.id;
          return (
            <article
              key={p.id}
              className={`overflow-hidden rounded-xl border bg-surface-elev transition-all ${
                isOpen ? "border-ink/40 shadow-elev" : "border-line hover:border-ink/20"
              }`}
            >
              <button
                onClick={() => setOpen(isOpen ? "" : p.id)}
                className="flex w-full items-center gap-6 px-6 py-5 text-left"
              >
                <span className="font-mono-tight text-xs text-ink-soft">
                  CASE_{String(i + 1).padStart(2, "0")}
                </span>
                <div className="flex-1">
                  <div className="font-display text-xl text-ink">{p.name}</div>
                  <div className="mt-0.5 text-sm text-ink-soft">{p.tag}</div>
                </div>
                <span
                  className={`font-mono-tight text-accent transition-transform ${
                    isOpen ? "rotate-90" : ""
                  }`}
                >
                  →
                </span>
              </button>

              {isOpen && (
                <div className="grid gap-6 border-t border-line bg-background/40 px-6 py-7 md:grid-cols-2 lg:grid-cols-3 animate-fade-in">
                  <Field label="Problem" body={p.problem} />
                  <Field label="Architecture" body={p.architecture} />
                  <Field label="Implementation" body={p.implementation} />
                  <Field label="System Decision" body={p.decisions} />
                  <List label="Challenges" items={p.challenges} />
                  <List label="Key Features" items={p.features} />
                  <div className="md:col-span-2 lg:col-span-3">
                    <Label>Technology Choices</Label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {p.stack.map((s) => (
                        <span key={s} className="chip">{s}</span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </SectionShell>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
      {children}
    </div>
  );
}
function Field({ label, body }: { label: string; body: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <p className="mt-2 text-sm leading-relaxed text-ink">{body}</p>
    </div>
  );
}
function List({ label, items }: { label: string; items: string[] }) {
  return (
    <div>
      <Label>{label}</Label>
      <ul className="mt-2 space-y-1.5">
        {items.map((it) => (
          <li key={it} className="flex items-start gap-2 text-sm text-ink">
            <span className="mt-2 h-px w-3 shrink-0 bg-accent" />
            {it}
          </li>
        ))}
      </ul>
    </div>
  );
}
