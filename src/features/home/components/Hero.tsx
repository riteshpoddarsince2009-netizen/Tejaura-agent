import { TejauraLogo } from "@/components/common/TejauraLogo";
import { ArchitectureDiagram } from "./ArchitectureDiagram";

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden pt-28 pb-24 md:pt-40 md:pb-32">
      {/* faint background grid + glow */}
      <div className="absolute inset-0 dot-grid-bg opacity-50" aria-hidden />
      <div
        className="absolute inset-0"
        style={{ background: "var(--gradient-mesh)" }}
        aria-hidden
      />

      {/* watermark logo */}
      <div
        className="pointer-events-none absolute -right-10 top-20 hidden opacity-[0.04] md:block"
        aria-hidden
      >
        <TejauraLogo size="xl" showTagline={false} />
      </div>

      <div className="relative mx-auto grid max-w-7xl gap-16 px-6 lg:grid-cols-12 lg:gap-10">
        {/* left: copy */}
        <div className="lg:col-span-7">
          <div className="animate-fade-up" style={{ animationDelay: "0.05s" }}>
            <TejauraLogo size="md" />
          </div>

          <div className="mt-10 flex items-center gap-3 animate-fade-up" style={{ animationDelay: "0.15s" }}>
            <span className="chip">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inset-0 rounded-full bg-accent animate-pulse-glow" />
                <span className="relative h-1.5 w-1.5 rounded-full bg-accent" />
              </span>
              Software engineering, productionised
            </span>
          </div>

          <h1
            className="mt-6 font-display text-[clamp(2.6rem,6vw,5.25rem)] leading-[0.98] tracking-tight text-ink text-balance animate-fade-up"
            style={{ animationDelay: "0.25s" }}
          >
            Building software that{" "}
            <span className="relative inline-block">
              <span className="relative z-10">powers</span>
              <span
                className="absolute inset-x-0 bottom-1 -z-0 h-3 bg-accent/70 md:h-4"
                aria-hidden
              />
            </span>{" "}
            modern businesses.
          </h1>

          <p
            className="mt-7 max-w-xl text-[1.05rem] leading-relaxed text-ink-soft text-pretty animate-fade-up"
            style={{ animationDelay: "0.35s" }}
          >
            We engineer scalable web applications, APIs, automation systems, intelligent platforms,
            and digital products built for real-world performance.
          </p>

          <div
            className="mt-10 flex flex-wrap items-center gap-4 animate-fade-up"
            style={{ animationDelay: "0.45s" }}
          >
            <a
              href="#contact"
              className="group inline-flex items-center gap-3 rounded-md bg-ink px-5 py-3.5 text-sm font-semibold text-background shadow-soft transition-all hover:-translate-y-0.5 hover:shadow-elev"
            >
              Start a Project
              <span className="font-mono-tight text-accent transition-transform group-hover:translate-x-0.5">
                →
              </span>
            </a>
            <a
              href="#work"
              className="group inline-flex items-center gap-3 rounded-md border border-line bg-surface-elev px-5 py-3.5 text-sm font-semibold text-ink transition-all hover:border-ink/30"
            >
              Explore Our Work
              <span className="font-mono-tight text-ink-soft transition-transform group-hover:translate-x-0.5">
                ↗
              </span>
            </a>
          </div>

          <div
            className="mt-14 grid max-w-md grid-cols-3 gap-6 border-t border-line pt-6 animate-fade-up"
            style={{ animationDelay: "0.55s" }}
          >
            {[
              { k: "99.95%", v: "Uptime SLO" },
              { k: "<150ms", v: "API p95" },
              { k: "0", v: "Tech debt shipped" },
            ].map((s) => (
              <div key={s.v}>
                <div className="font-display text-2xl text-ink">{s.k}</div>
                <div className="mt-1 font-mono-tight text-[0.65rem] uppercase tracking-[0.18em] text-ink-soft">
                  {s.v}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* right: architecture */}
        <div className="lg:col-span-5">
          <div className="animate-fade-up" style={{ animationDelay: "0.4s" }}>
            <ArchitectureDiagram />
          </div>
        </div>
      </div>
    </section>
  );
}
