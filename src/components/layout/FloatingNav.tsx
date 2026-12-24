import { useEffect, useState } from "react";
import { TejauraLogo } from "@/components/common/TejauraLogo";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { Menu, X, ArrowUpRight, Search, Terminal } from "lucide-react";

const navItems = [
  { label: "Services", href: "#services", number: "01", desc: "Core software engineering capabilities" },
  { label: "Why Us", href: "#why", number: "02", desc: "Architecture rigor & production standards" },
  { label: "Tech Stack", href: "#stack", number: "03", desc: "Connected ecosystem & technology graph" },
  { label: "Case Studies", href: "#work", number: "04", desc: "Shipped systems, architecture & ADRs" },
  { label: "Delivery Pipeline", href: "#process", number: "05", desc: "7-stage development lifecycle" },
  { label: "Principles", href: "#principles", number: "06", desc: "Engineering commitments & SLAs" },
  { label: "Contact", href: "#contact", number: "07", desc: "Project inquiry & scoping terminal" },
];

export function FloatingNav() {
  const [open, setOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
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
      if (e.key === "Escape") {
        setOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filteredItems = navItems.filter(
    (item) =>
      item.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.desc.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <>
      {/* ─── Top Fixed Header ─── */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 ${
          scrolled
            ? "border-b border-line bg-surface/90 py-3 shadow-soft backdrop-blur-md"
            : "bg-transparent py-5"
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6">
          {/* Zone 1: Wordmark */}
          <a href="#top" className="flex items-center gap-2" aria-label="Tejaura Home">
            <TejauraLogo size="sm" showTagline={false} />
          </a>

          {/* Zone 2: Navigation Links (Desktop) */}
          <nav className="hidden items-center gap-7 text-sm font-medium text-ink-soft lg:flex">
            {navItems.slice(0, 6).map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="whitespace-nowrap transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Zone 3: Actions & Toggle */}
          <div className="flex items-center gap-3">
            <ThemeToggle />

            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Open command palette"
              className="hidden items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 font-mono-tight text-xs text-ink-soft transition-colors hover:border-ink/40 hover:text-ink sm:flex"
            >
              <Search className="h-3.5 w-3.5 text-accent" />
              <span>Jump to…</span>
              <kbd className="rounded border border-line bg-muted px-1.5 py-0.5 text-[0.65rem]">
                ⌘K
              </kbd>
            </button>

            <a
              href="#contact"
              className="hidden rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-background shadow-soft transition-all hover:-translate-y-0.5 hover:shadow-elev sm:inline-flex items-center gap-1.5"
            >
              <span>Start Project</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-accent" />
            </a>

            {/* Mobile Hamburger Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle mobile menu"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink lg:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="border-b border-line bg-surface px-6 py-4 shadow-elev lg:hidden animate-fade-in">
            <nav className="flex flex-col gap-3">
              {navItems.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between py-2 text-sm font-medium text-ink hover:text-accent"
                >
                  <span>{item.label}</span>
                  <span className="font-mono-tight text-xs text-ink-soft">{item.number}</span>
                </a>
              ))}
              <div className="mt-3 pt-3 border-t border-line">
                <a
                  href="#contact"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink py-2.5 text-sm font-semibold text-background shadow-soft"
                >
                  <span>Initiate Project</span>
                  <ArrowUpRight className="h-4 w-4 text-accent" />
                </a>
              </div>
            </nav>
          </div>
        )}
      </header>

      {/* ─── Bottom Floating Command Bar ─── */}
      <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="group flex items-center gap-3 rounded-full border border-line bg-surface/95 px-4 py-2.5 shadow-elev backdrop-blur-md transition-all hover:border-ink/40 hover:scale-105"
        >
          <span className="relative flex h-2 w-2">
            <span className="absolute inset-0 rounded-full bg-accent animate-pulse-glow" />
            <span className="relative h-2 w-2 rounded-full bg-accent" />
          </span>
          <span className="font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-ink font-semibold">
            Navigate
          </span>
          <span className="hairline rounded px-1.5 py-0.5 font-mono-tight text-[0.6rem] text-ink-soft bg-muted">
            Cmd+K
          </span>
        </button>
      </div>

      {/* ─── Quick Jump Command Palette (Modal) ─── */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[15vh] backdrop-blur-sm animate-fade-in"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-elev animate-fade-up"
          >
            {/* Modal Header & Search */}
            <div className="flex items-center gap-3 border-b border-line px-4 py-3.5 bg-muted/30">
              <Terminal className="h-4 w-4 text-accent" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type to filter sections or topics…"
                className="w-full bg-transparent text-sm text-ink placeholder:text-ink-soft focus:outline-none font-mono-tight"
              />
              <span className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft whitespace-nowrap">
                [esc to close]
              </span>
            </div>

            {/* List */}
            <div className="max-h-[60vh] overflow-y-auto p-2">
              {filteredItems.length === 0 ? (
                <div className="py-8 text-center font-mono-tight text-xs text-ink-soft">
                  No matching section found for "{searchQuery}"
                </div>
              ) : (
                filteredItems.map((it) => (
                  <a
                    key={it.href}
                    href={it.href}
                    onClick={() => {
                      setOpen(false);
                      setSearchQuery("");
                    }}
                    className="group flex items-center justify-between rounded-lg px-4 py-3 transition-colors hover:bg-muted"
                  >
                    <div className="flex items-center gap-4">
                      <span className="font-mono-tight text-xs text-accent font-bold">
                        {it.number}
                      </span>
                      <div>
                        <div className="font-display text-base text-ink">{it.label}</div>
                        <div className="text-xs text-ink-soft">{it.desc}</div>
                      </div>
                    </div>
                    <span className="font-mono-tight text-xs text-accent opacity-0 transition-opacity group-hover:opacity-100">
                      Jump →
                    </span>
                  </a>
                ))
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-line bg-muted/40 px-4 py-2.5 font-mono-tight text-[0.65rem] text-ink-soft">
              <span>Tejaura Technologies Navigation Console</span>
              <span className="text-accent">Ready_</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
