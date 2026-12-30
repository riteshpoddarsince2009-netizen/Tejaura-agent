import { useState } from "react";

const projectTypes = ["Web App", "SaaS Platform", "API / Backend", "Enterprise", "Other"];
const budgets = ["< $10k", "$10k – $25k", "$25k – $75k", "$75k+"];

export function Contact() {
  const [form, setForm] = useState({
    name: "",
    email: "",
    company: "",
    projectType: "Web App",
    budget: "$10k – $25k",
    message: "",
  });
  const [state, setState] = useState<"idle" | "submitting" | "done">("idle");

  function update<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("submitting");
    setTimeout(() => setState("done"), 900);
  }

  return (
    <section id="contact" className="relative bg-background py-24 md:py-32">
      <div className="mx-auto max-w-5xl px-6">
        <div className="overflow-hidden rounded-xl border border-line bg-surface-elev shadow-elev">
          {/* terminal header */}
          <div className="flex items-center justify-between border-b border-line bg-background px-5 py-3">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-line" />
              <span className="h-2.5 w-2.5 rounded-full bg-line" />
              <span className="h-2.5 w-2.5 rounded-full bg-accent" />
              <span className="ml-3 font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-ink-soft">
                tejaura · contact_terminal
              </span>
            </div>
            <span className="font-mono-tight text-[0.65rem] text-accent">
              session.open<span className="animate-blink">_</span>
            </span>
          </div>

          {/* body */}
          <div className="grid gap-0 md:grid-cols-[1fr_1.4fr]">
            {/* left: signature */}
            <div className="border-b border-line bg-background p-8 md:border-b-0 md:border-r">
              <div className="font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-ink-soft">
                $ exec
              </div>
              <h2 className="mt-2 font-display text-3xl leading-tight text-ink">
                initiate_project<span className="text-accent">()</span>
              </h2>
              <p className="mt-4 text-sm text-ink-soft">
                Tell us what you're building. We'll respond within one business day with next steps,
                architectural questions, and a scoping plan.
              </p>

              <div className="mt-8 space-y-3 font-mono-tight text-xs text-ink-soft">
                <Line k="response_time" v="< 24h" />
                <Line k="kickoff_window" v="2 weeks" />
                <Line k="engagement_model" v="fixed | retainer" />
                <Line k="based_in" v="remote-first / global" />
              </div>
            </div>

            {/* right: form */}
            <div className="p-8">
              {state === "done" ? (
                <SuccessState />
              ) : (
                <form onSubmit={submit} className="space-y-5">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="name" required>
                      <input
                        required
                        value={form.name}
                        onChange={(e) => update("name", e.target.value)}
                        className="form-input"
                        placeholder="Your full name"
                      />
                    </Field>
                    <Field label="email" required>
                      <input
                        required
                        type="email"
                        value={form.email}
                        onChange={(e) => update("email", e.target.value)}
                        className="form-input"
                        placeholder="you@company.com"
                      />
                    </Field>
                  </div>
                  <Field label="company">
                    <input
                      value={form.company}
                      onChange={(e) => update("company", e.target.value)}
                      className="form-input"
                      placeholder="Optional"
                    />
                  </Field>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="project_type">
                      <Chips
                        options={projectTypes}
                        value={form.projectType}
                        onChange={(v) => update("projectType", v)}
                      />
                    </Field>
                    <Field label="budget">
                      <Chips
                        options={budgets}
                        value={form.budget}
                        onChange={(v) => update("budget", v)}
                      />
                    </Field>
                  </div>
                  <Field label="message" required>
                    <textarea
                      required
                      rows={4}
                      value={form.message}
                      onChange={(e) => update("message", e.target.value)}
                      className="form-input resize-none"
                      placeholder="What are you trying to build? What does success look like?"
                    />
                  </Field>

                  <div className="flex items-center justify-between border-t border-line pt-5">
                    <span className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
                      payload encrypted · in transit
                    </span>
                    <button
                      type="submit"
                      disabled={state === "submitting"}
                      className="group inline-flex items-center gap-2 rounded-md bg-ink px-5 py-3 text-sm font-semibold text-background transition-all hover:-translate-y-0.5 hover:shadow-elev disabled:opacity-60"
                    >
                      {state === "submitting" ? "transmitting…" : "transmit()"}
                      <span className="text-accent">→</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
          <span>© {new Date().getFullYear()} Tejaura Technologies</span>
          <span>built · shipped · maintained</span>
        </div>
      </div>

      <style>{`
        .form-input {
          width: 100%;
          background: var(--color-background);
          border: 1px solid var(--color-line);
          border-radius: 6px;
          padding: 0.7rem 0.9rem;
          font-size: 0.875rem;
          color: var(--color-ink);
          transition: border-color 0.2s, box-shadow 0.2s;
          font-family: inherit;
        }
        .form-input:focus {
          outline: none;
          border-color: var(--brand-ink);
          box-shadow: 0 0 0 3px rgba(100,245,92,0.15);
        }
      `}</style>
    </section>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-2 font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
        {label}
        {required && <span className="text-accent">*</span>}
      </span>
      {children}
    </label>
  );
}

function Chips({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          type="button"
          key={o}
          onClick={() => onChange(o)}
          className={`rounded-md border px-3 py-1.5 text-xs transition-all ${
            value === o
              ? "border-ink bg-ink text-background"
              : "border-line bg-surface-elev text-ink-soft hover:border-ink/30"
          }`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-line pb-1.5">
      <span>{k}</span>
      <span className="text-ink">{v}</span>
    </div>
  );
}

function SuccessState() {
  return (
    <div className="flex h-full min-h-[340px] flex-col items-start justify-center animate-fade-up">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-accent shadow-glow">
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="#2A3542" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12l5 5L20 7" />
        </svg>
      </div>
      <h3 className="mt-6 font-display text-2xl text-ink">
        Transmission received.
      </h3>
      <p className="mt-3 max-w-sm text-sm text-ink-soft">
        Your project request has been queued. We'll review the brief and respond within one business
        day with next steps and scoping questions.
      </p>
      <div className="mt-6 font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-accent">
        status · 200 ok
      </div>
    </div>
  );
}
