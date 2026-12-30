import { useEffect, useState } from "react";

const items = [
  { label: "Services", href: "#services" },
  { label: "Why", href: "#why" },
  { label: "Stack", href: "#stack" },
  { label: "Work", href: "#work" },
  { label: "Process", href: "#process" },
  { label: "Principles", href: "#principles" },
  { label: "Contact", href: "#contact" },
];

export function FloatingNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const logoSrc = "/tejaura.png";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 60);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <div
        className={`fixed top-5 left-6 z-40 transition-all duration-500 ${
          scrolled ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-2 opacity-0"
        }`}
      >
        <a href="#top" aria-label="Tejaura home">
          <img src={logoSrc} alt="Tejaura" className="h-10 w-auto" />
        </a>
      </div>

      <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2">
        <button
          onClick={() => setOpen(true)}
          className="group flex items-center gap-3 rounded-full border border-line bg-surface-elev/90 px-4 py-2.5 shadow-elev backdrop-blur-md transition-all hover:border-ink/30"
        >
          <span className="relative flex h-2 w-2">
            <span className="absolute inset-0 rounded-full bg-accent animate-pulse-glow" />
            <span className="relative h-2 w-2 rounded-full bg-accent" />
          </span>
          <span className="font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-ink">
            Navigate
          </span>
          <span className="hairline rounded px-1.5 py-0.5 font-mono-tight text-[0.6rem] text-ink-soft">
            Ctrl/Cmd+K
          </span>
        </button>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[18vh] backdrop-blur-sm animate-fade-in"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg overflow-hidden rounded-xl border border-line bg-surface-elev shadow-elev animate-fade-up"
          >
            <div className="flex items-center gap-3 border-b border-line px-5 py-4">
              <img src={logoSrc} alt="Tejaura" className="h-10 w-auto" />
              <div className="ml-auto font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
                navigate_
              </div>
            </div>
            <nav className="p-2">
              {items.map((it, i) => (
                <a
                  key={it.href}
                  href={it.href}
                  onClick={() => setOpen(false)}
                  className="group flex items-center justify-between rounded-md px-4 py-3 transition-colors hover:bg-muted"
                >
                  <div className="flex items-center gap-4">
                    <span className="font-mono-tight text-[0.7rem] text-ink-soft">0{i + 1}</span>
                    <span className="font-display text-lg text-ink">{it.label}</span>
                  </div>
                  <span className="font-mono-tight text-xs text-ink-soft opacity-0 transition-opacity group-hover:opacity-100">
                    {it.href}
                  </span>
                </a>
              ))}
            </nav>
            <div className="border-t border-line bg-muted/40 px-5 py-2.5 font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
              esc to close
            </div>
          </div>
        </div>
      )}
    </>
  );
}
