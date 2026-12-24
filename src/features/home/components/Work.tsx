import { useState } from "react";
import { SectionShell } from "./Services";
import { ChevronDown, ArrowRight, Layers, Cpu, ShieldAlert, CheckCircle2 } from "lucide-react";

export type ProjectCase = {
  id: string;
  number: string;
  name: string;
  tag: string;
  category: "AI & Platform" | "Developer Tools" | "Cloud Infrastructure" | "SaaS Workspace";
  metrics: string;
  problem: string;
  architecture: string;
  challenges: string[];
  implementation: string;
  stack: string[];
  features: string[];
  decisions: string;
};

const projects: ProjectCase[] = [
  {
    id: "jeerai",
    number: "CASE_01",
    name: "JeerAI Platform",
    tag: "High-Throughput Intelligent RAG Pipeline",
    category: "AI & Platform",
    metrics: "+420% Developer Velocity · <180ms Token Streaming",
    problem: "Enterprise engineers lost hours stitching LLM tools, prompts, and context across siloed repositories and legacy documentation portals.",
    architecture: "Stateless inference gateway + pgvector store + adaptive RAG pipeline with provider-agnostic failover routing.",
    challenges: [
      "Dynamic cost budgeting across multiple LLM providers",
      "Sliding context window truncation strategy",
      "Low-latency streaming with client-side cancellation tokens",
      "Rigorous evaluation benchmarks and hallucination guardrails",
    ],
    implementation: "Edge-routed streaming responses with persistent memory sessions and an abstraction layer for sub-second provider failover.",
    stack: ["Next.js", "Node.js", "PostgreSQL (pgvector)", "Redis", "Edge Functions", "Docker"],
    features: [
      "Multi-provider routing with automatic retry",
      "Session-persistent context indexing",
      "Zero-latency streaming UI with syntax highlighting",
      "Per-tenant usage analytics and token throttling",
    ],
    decisions: "Adopted PostgreSQL with pgvector rather than a stand-alone vector database to avoid multi-system sync drift and retain strict ACID transactional integrity.",
  },
  {
    id: "jpp",
    number: "CASE_02",
    name: "J++ Compiler Accelerator",
    tag: "Enterprise Java Tooling & Scaffolding Engine",
    category: "Developer Tools",
    metrics: "-68% Boilerplate Overhead · <1.2s Cold Compilation",
    problem: "Enterprise Java teams routinely burned entire sprints on redundant boilerplate that could be templated, linted, and deterministically generated.",
    architecture: "Plugin host + ASM-backed bytecode transformer + opinionated Spring Boot starter archetypes.",
    challenges: [
      "JVM cold startup latency in CI environments",
      "Strict backward compatibility across JDK 17 to JDK 21",
      "Isolated plugin sandboxing without memory leaks",
      "Native IntelliJ and Eclipse LSP integrations",
    ],
    implementation: "Engineered a modular SPI runtime with hot-swappable plugins and a native CLI driver that compiles code in under 1.2 seconds cold.",
    stack: ["Java 21", "Spring Boot", "ASM Bytecode", "Gradle", "Docker", "JUnit 5"],
    features: [
      "Type-safe domain entity scaffolding",
      "Custom AST lint rules with automated fixes",
      "Zero-downtime migration helpers",
      "Strict branch policy CI verification gates",
    ],
    decisions: "Adopted a lightweight Service Provider Interface (SPI) rather than a heavy OSGi runtime container to minimize runtime footprint and onboarding friction.",
  },
  {
    id: "shortify",
    number: "CASE_03",
    name: "Shortify Intelligence",
    tag: "Global Edge Redirection & Link Analytics Core",
    category: "Cloud Infrastructure",
    metrics: "28ms p95 Global Latency · 100M+ Monthly Hits",
    problem: "Global marketing operations required link redirects with strict audit verification, geographic split routing, and real-time fraud mitigation.",
    architecture: "Globally distributed edge cache with stateless worker nodes; event streams ingested asynchronously via distributed queues.",
    challenges: [
      "Sub-30ms p95 global redirect latency SLA",
      "DDoS mitigation and automated bot filtering",
      "Instant automated custom domain TLS certificate provisioning",
      "Zero-overhead click fraud and crawler filtering",
    ],
    implementation: "Redirect worker nodes operate on edge compute with globally replicated key-value storage; all telemetry streams asynchronously via queue workers.",
    stack: ["Node.js", "PostgreSQL", "Redis", "Cloudflare Workers KV", "Kafka", "Docker"],
    features: [
      "Automated custom domain DNS verification",
      "Geographic and device-based routing rules",
      "Real-time analytics aggregation with zero redirect lag",
      "Dynamic QR code generator and UTM parameters engine",
    ],
    decisions: "Decoupled the critical path redirection engine from the analytics pipeline entirely, guaranteeing that analytical load never degrades redirect latency.",
  },
  {
    id: "imaginoid",
    number: "CASE_04",
    name: "Imaginoid Studio",
    tag: "Generative Imaging & Collaborative Asset Canvas",
    category: "SaaS Workspace",
    metrics: "60 FPS Canvas Navigation · 0 Data Loss Graph History",
    problem: "Product designers juggled multiple fragmented AI visual tools, none of which supported project state, design references, or undoable iteration graphs.",
    architecture: "Workspace service + content-addressed object store asset pipeline + multi-model neural adapter layer.",
    challenges: [
      "Reliable chunked transfer of high-resolution 4K asset buffers",
      "Non-destructive versioned canvas asset graphs",
      "Handling non-deterministic model variance across generations",
      "Smooth real-time collaborative cursor positioning",
    ],
    implementation: "Resumable uploads, SHA-256 content-addressed asset storage, and a client-side immutable state graph that effortlessly survives user sessions.",
    stack: ["React 19", "TypeScript", "Node.js", "MongoDB", "S3 Storage", "WebSockets"],
    features: [
      "Infinite spatial reference boards",
      "Branching visual iteration tree with one-click rollback",
      "Real-time multiplayer collaborative room sync",
      "Multi-format batch production export pipelines",
    ],
    decisions: "Utilized content-addressed SHA-256 storage keys, making visual asset versioning, global deduplication, and zero-latency rollbacks mathematically trivial.",
  },
];

export function Work() {
  const [openId, setOpenId] = useState<string>("jeerai");
  const [activeCategory, setActiveCategory] = useState<string>("All");

  const categories = ["All", "AI & Platform", "Developer Tools", "Cloud Infrastructure", "SaaS Workspace"];

  const filteredProjects = activeCategory === "All"
    ? projects
    : projects.filter((p) => p.category === activeCategory);

  return (
    <SectionShell
      id="work"
      eyebrow="Case Studies"
      title={
        <>
          Engineering case studies,
          <br />
          <span className="text-ink-soft">not just screenshots.</span>
        </>
      }
      lead="Each project represents a production system we designed, engineered, and shipped. Here is how we solved real engineering constraints."
    >
      {/* Category Filter */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setActiveCategory(cat)}
            className={`rounded-lg px-3.5 py-1.5 font-mono-tight text-xs font-medium transition-all ${
              activeCategory === cat
                ? "bg-ink text-background shadow-soft"
                : "border border-line bg-surface text-ink-soft hover:text-ink hover:border-ink/40"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Case Study Cards */}
      <div className="space-y-4">
        {filteredProjects.map((p) => {
          const isOpen = openId === p.id;

          return (
            <article
              key={p.id}
              className={`overflow-hidden rounded-2xl border bg-surface transition-all ${
                isOpen
                  ? "border-ink/40 shadow-elev"
                  : "border-line hover:border-ink/30 hover:shadow-soft"
              }`}
            >
              {/* Accordion Trigger Header */}
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? "" : p.id)}
                className="flex w-full items-center justify-between gap-4 p-6 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-expanded={isOpen}
              >
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-mono-tight text-xs font-bold text-accent">
                    {p.number}
                  </span>
                  <div>
                    <h3 className="font-display text-xl font-bold text-ink">
                      {p.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-ink-soft font-mono-tight">
                      {p.tag}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <span className="hidden font-mono-tight text-xs font-semibold text-accent md:inline-block">
                    {p.metrics}
                  </span>
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink transition-transform duration-300 ${
                      isOpen ? "rotate-180 bg-ink text-background" : ""
                    }`}
                  >
                    <ChevronDown className="h-4 w-4" />
                  </div>
                </div>
              </button>

              {/* Expanded Details */}
              {isOpen && (
                <div className="border-t border-line bg-background/50 p-6 md:p-8 animate-fade-in">
                  <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {/* Problem */}
                    <div className="rounded-xl border border-line bg-surface p-5">
                      <div className="flex items-center gap-2 font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        <ShieldAlert className="h-3.5 w-3.5 text-accent" />
                        <span>The Problem</span>
                      </div>
                      <p className="text-sm leading-relaxed text-ink">{p.problem}</p>
                    </div>

                    {/* Architecture */}
                    <div className="rounded-xl border border-line bg-surface p-5">
                      <div className="flex items-center gap-2 font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        <Layers className="h-3.5 w-3.5 text-accent" />
                        <span>System Architecture</span>
                      </div>
                      <p className="text-sm leading-relaxed text-ink">{p.architecture}</p>
                    </div>

                    {/* Architectural Decision Record */}
                    <div className="rounded-xl border border-line bg-surface p-5">
                      <div className="flex items-center gap-2 font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        <Cpu className="h-3.5 w-3.5 text-accent" />
                        <span>Architectural Trade-Off</span>
                      </div>
                      <p className="text-sm leading-relaxed text-ink">{p.decisions}</p>
                    </div>

                    {/* Implementation Details */}
                    <div className="rounded-xl border border-line bg-surface p-5 md:col-span-2">
                      <div className="font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        Implementation Notes
                      </div>
                      <p className="text-sm leading-relaxed text-ink">{p.implementation}</p>
                    </div>

                    {/* Key Technical Challenges */}
                    <div className="rounded-xl border border-line bg-surface p-5">
                      <div className="font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        Overcome Challenges
                      </div>
                      <ul className="space-y-1.5">
                        {p.challenges.map((c) => (
                          <li key={c} className="flex items-start gap-1.5 text-xs text-ink">
                            <span className="h-1.5 w-1.5 rounded-full bg-accent mt-1.5 shrink-0" />
                            <span className="leading-snug">{c}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Features & Technology Chips */}
                    <div className="md:col-span-2 lg:col-span-3 rounded-xl border border-line bg-surface p-5">
                      <div className="font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-3">
                        Production Technology Choices
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {p.stack.map((s) => (
                          <span
                            key={s}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-muted/60 px-3 py-1 font-mono-tight text-xs text-ink"
                          >
                            <CheckCircle2 className="h-3 w-3 text-accent" />
                            <span>{s}</span>
                          </span>
                        ))}
                      </div>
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
