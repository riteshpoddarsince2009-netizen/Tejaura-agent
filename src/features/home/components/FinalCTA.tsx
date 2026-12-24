import { ArrowRight, ArrowUpRight } from "lucide-react";
import { TejauraLogo } from "@/components/common/TejauraLogo";

export function FinalCTA() {
  return (
    <section className="relative overflow-hidden bg-ink text-background py-24 md:py-36">
      {/* Background patterns and radial glow */}
      <div className="absolute inset-0 dot-grid-bg opacity-10 pointer-events-none" style={{ color: "#fff" }} />
      <div
        className="pointer-events-none absolute -bottom-32 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full"
        style={{
          background: "radial-gradient(circle, rgba(100,245,92,0.22), transparent 70%)",
        }}
        aria-hidden="true"
      />

      <div className="relative mx-auto max-w-6xl px-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/5 px-3 py-1 font-mono-tight text-xs text-white/80">
          <span>/</span>
          <span>Next Step</span>
        </div>

        <h2 className="mt-8 font-display text-[clamp(2.5rem,6vw,5.5rem)] leading-[1.02] tracking-tight">
          Let's build something{" "}
          <span className="text-accent underline decoration-accent/40 underline-offset-8">
            exceptional.
          </span>
        </h2>

        <p className="mt-6 max-w-xl text-base md:text-xl text-white/75 leading-relaxed">
          From technical discovery to global production release, we engineer software designed to scale without friction.
        </p>

        <div className="mt-10 flex flex-wrap items-center gap-4">
          <a
            href="#contact"
            className="group inline-flex items-center gap-2.5 rounded-lg bg-accent px-7 py-4 text-sm font-bold text-ink shadow-glow transition-all hover:-translate-y-0.5 hover:brightness-105"
          >
            <span>Start Your Project</span>
            <ArrowRight className="h-4 w-4 text-ink transition-transform group-hover:translate-x-1" />
          </a>

          <a
            href="#work"
            className="group inline-flex items-center gap-2.5 rounded-lg border border-white/20 bg-white/5 px-7 py-4 text-sm font-semibold text-white/90 transition-all hover:border-white/50 hover:bg-white/10"
          >
            <span>Explore Case Studies</span>
            <ArrowUpRight className="h-4 w-4 text-white/70 transition-transform group-hover:translate-x-0.5" />
          </a>
        </div>

        {/* Footer Brand Lockup */}
        <div className="mt-24 flex flex-wrap items-center justify-between gap-6 border-t border-white/15 pt-8">
          <div>
            <TejauraLogo size="sm" showTagline={false} className="text-white brightness-200" />
            <p className="mt-1.5 font-mono-tight text-xs text-white/50">
              High-performance software engineering & cloud architecture.
            </p>
          </div>

          <div className="font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-white/50 text-right">
            <span>© {new Date().getFullYear()} Tejaura Technologies · All rights reserved.</span>
          </div>
        </div>
      </div>
    </section>
  );
}
