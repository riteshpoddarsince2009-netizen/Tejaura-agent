import { useEffect, useState } from "react";
import { TejauraLogo } from "@/components/common/TejauraLogo";

export function LoadingSequence() {
  const [done, setDone] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => setFadeOut(true), 1200);
    const t2 = setTimeout(() => setDone(true), 1600);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  if (done) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-background transition-opacity duration-400 ${
        fadeOut ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      aria-hidden="true"
    >
      <div className="absolute inset-0" style={{ background: "var(--gradient-glow)" }} />
      <div className="relative w-[min(22rem,85vw)] animate-fade-up text-center">
        <div className="flex justify-center mb-6">
          <TejauraLogo size="lg" />
        </div>

        {/* Shimmer Progress bar */}
        <div className="h-0.5 w-full overflow-hidden rounded-full bg-line">
          <div
            className="h-full bg-accent transition-all"
            style={{
              animation: "shimmer 1.2s var(--ease-out-soft) forwards",
              width: "100%",
            }}
          />
        </div>

        <div className="mt-4 flex items-center justify-between font-mono-tight text-[0.68rem] uppercase tracking-[0.25em] text-ink-soft">
          <span>Initializing</span>
          <span className="text-accent font-semibold">
            Ready<span className="animate-blink">_</span>
          </span>
        </div>
      </div>
    </div>
  );
}
