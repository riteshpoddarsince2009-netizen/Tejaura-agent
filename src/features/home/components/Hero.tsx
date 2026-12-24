import { TejauraLogo } from "@/components/common/TejauraLogo";
import { ArchitectureDiagram } from "./ArchitectureDiagram";
import { ArrowRight, ArrowUpRight, ShieldCheck, Zap, Server } from "lucide-react";

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden pt-28 pb-20 md:pt-36 md:pb-28">
      {/* Background Dot Grid and Glow Mesh */}
      <div className="absolute inset-0 dot-grid-bg opacity-40 pointer-events-none" aria-hidden="true" />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: "var(--gradient-mesh)" }}
        aria-hidden="true"
      />

      <div className="relative mx-auto max-w-7xl px-6">
        <div className="grid gap-12 lg:grid-cols-12 lg:gap-8 items-center">
          {/* Left: Copy & Value Proposition */}
          <div className="lg:col-span-7">
            {/* Logo */}
            <div className="animate-fade-up">
              <TejauraLogo size="md" />
            </div>

            {/* Quiet Subtitle Badge (No Pill) */}
            <div className="mt-8 flex items-center gap-2.5 text-xs text-ink-soft animate-fade-up font-mono-tight">
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-accent" />
              </span>
              <span>Software Engineering, Productionised</span>
              <span aria-hidden="true">·</span>
              <span>Enterprise Grade</span>
            </div>

            {/* Display Headline */}
            <h1 className="mt-6 font-display text-[clamp(2.4rem,5.5vw,4.5rem)] leading-[1.04] tracking-tight text-ink animate-fade-up">
              Building software that{" "}
              <span className="relative inline-block">
                <span className="relative z-10">powers</span>
                <span
                  className="absolute inset-x-0 bottom-1.5 -z-0 h-3.5 bg-accent/70 md:h-4.5 rounded-sm"
                  aria-hidden="true"
                />
              </span>{" "}
              modern enterprises.
            </h1>

            {/* Lead paragraph */}
            <p className="mt-6 max-w-xl text-base md:text-lg leading-relaxed text-ink-soft animate-fade-up">
              We design and engineer resilient web applications, mission-critical APIs, automated workflow
              pipelines, and intelligent data systems built to withstand production scale.
            </p>

            {/* CTAs */}
            <div className="mt-9 flex flex-wrap items-center gap-4 animate-fade-up">
              <a
                href="#contact"
                className="group inline-flex items-center gap-2.5 rounded-lg bg-ink px-6 py-3.5 text-sm font-semibold text-background shadow-soft transition-all hover:-translate-y-0.5 hover:shadow-elev"
              >
                <span>Initiate Project</span>
                <ArrowRight className="h-4 w-4 text-accent transition-transform group-hover:translate-x-1" />
              </a>

              <a
                href="#work"
                className="group inline-flex items-center gap-2.5 rounded-lg border border-line bg-surface px-6 py-3.5 text-sm font-semibold text-ink transition-all hover:border-ink/40 hover:bg-muted"
              >
                <span>Read Case Studies</span>
                <ArrowUpRight className="h-4 w-4 text-ink-soft transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </a>
            </div>

            {/* Key Engineering SLO Metrics */}
            <div className="mt-12 grid max-w-lg grid-cols-3 gap-6 border-t border-line pt-6 animate-fade-up">
              <div>
                <div className="flex items-center gap-1.5 text-ink font-display text-2xl font-bold">
                  <ShieldCheck className="h-5 w-5 text-accent" />
                  <span>99.95%</span>
                </div>
                <div className="mt-1 font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft">
                  Uptime SLO
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-ink font-display text-2xl font-bold">
                  <Zap className="h-5 w-5 text-accent" />
                  <span>&lt;150ms</span>
                </div>
                <div className="mt-1 font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft">
                  API p95 Latency
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-ink font-display text-2xl font-bold">
                  <Server className="h-5 w-5 text-accent" />
                  <span>Zero</span>
                </div>
                <div className="mt-1 font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft">
                  Shipped Debt
                </div>
              </div>
            </div>
          </div>

          {/* Right: Architecture Diagram */}
          <div className="lg:col-span-5 animate-fade-up">
            <ArchitectureDiagram />
          </div>
        </div>
      </div>
    </section>
  );
}
