import { useEffect, useState } from "react";

export function LoadingSequence() {
  const [done, setDone] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => setFadeOut(true), 1400);
    const t2 = setTimeout(() => setDone(true), 1900);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  if (done) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-background transition-opacity duration-500 ${
        fadeOut ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      aria-hidden
    >
      <div className="absolute inset-0" style={{ background: "var(--gradient-glow)" }} />
      <div className="relative w-[min(22rem,80vw)] animate-fade-up">
        <img src="/tejaura.png" alt="Tejaura" className="mx-auto h-24 w-auto md:h-28" />
        <div className="mt-6 h-px w-full overflow-hidden bg-line">
          <div
            className="h-full bg-accent"
            style={{ animation: "shimmer 1.4s var(--ease-out-soft) forwards", width: "100%" }}
          />
        </div>
        <div className="mt-3 flex items-center justify-between font-mono-tight text-[0.65rem] uppercase tracking-[0.3em] text-ink-soft">
          <span>booting</span>
          <span className="text-accent">
            ready<span className="animate-blink">_</span>
          </span>
        </div>
      </div>
    </div>
  );
}
