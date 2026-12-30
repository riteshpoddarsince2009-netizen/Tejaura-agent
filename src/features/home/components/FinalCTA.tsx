export function FinalCTA() {
  return (
    <section className="relative overflow-hidden bg-ink text-background">
      <div className="absolute inset-0 dot-grid-bg opacity-[0.08]" style={{ color: "#fff" }} />
      <div
        className="pointer-events-none absolute -bottom-32 left-1/2 h-[560px] w-[560px] -translate-x-1/2 rounded-full"
        style={{
          background: "radial-gradient(circle, rgba(100,245,92,0.25), transparent 70%)",
        }}
      />

      <div className="relative mx-auto max-w-6xl px-6 py-28 md:py-40">
        <div className="chip border-white/15 bg-white/5 text-white/70">/ next step</div>
        <h2 className="mt-8 font-display text-[clamp(2.6rem,6.5vw,5.75rem)] leading-[1] tracking-tight text-balance">
          Let's build something{" "}
          <span className="text-accent">exceptional.</span>
        </h2>
        <p className="mt-8 max-w-xl text-lg text-white/65 text-pretty">
          From concept to production, we engineer software designed to scale.
        </p>

        <div className="mt-12 flex flex-wrap items-center gap-4">
          <a
            href="#contact"
            className="group inline-flex items-center gap-3 rounded-md bg-accent px-6 py-4 text-sm font-semibold text-ink shadow-glow transition-all hover:-translate-y-0.5"
          >
            Start Your Project
            <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </a>
          <a
            href="#work"
            className="inline-flex items-center gap-3 rounded-md border border-white/20 px-6 py-4 text-sm font-semibold text-white/90 transition-colors hover:border-white/60"
          >
            See case studies
          </a>
        </div>

        <div className="mt-24 flex items-end justify-between border-t border-white/10 pt-8">
          <div className="opacity-80">
            <img src="/tejaura.png" alt="Tejaura" className="h-10 w-auto" />
          </div>
          <div className="text-right font-mono-tight text-[0.65rem] uppercase tracking-[0.25em] text-white/40">
            est. for the long term
          </div>
        </div>
      </div>
    </section>
  );
}
