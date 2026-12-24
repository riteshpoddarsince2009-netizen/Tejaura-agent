import React, { useState } from "react";
import { ArrowRight, CheckCircle2, RotateCcw, Clock, Calendar, Globe, Sparkles } from "lucide-react";

type FormState = {
  name: string;
  email: string;
  company: string;
  projectType: string;
  budget: string;
  message: string;
};

const projectTypes = [
  "Full-Stack Web App",
  "High-Scale Backend / API",
  "SaaS Platform Core",
  "AI / RAG Pipeline",
  "System Architecture Review",
];

const budgetRanges = [
  "Under $10,000",
  "$10,000 – $25,000",
  "$25,000 – $50,000",
  "$50,000+",
];

export function Contact() {
  const [form, setForm] = useState<FormState>({
    name: "",
    email: "",
    company: "",
    projectType: projectTypes[0],
    budget: budgetRanges[1],
    message: "",
  });

  const [status, setStatus] = useState<"idle" | "submitting" | "success">("idle");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = "Full name is required";
    if (!form.email.trim()) {
      errs.email = "Email address is required";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      errs.email = "Please enter a valid email address";
    }
    if (!form.message.trim()) errs.message = "Please describe what you are looking to build";
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setStatus("submitting");
    setTimeout(() => {
      setStatus("success");
    }, 800);
  };

  const handleReset = () => {
    setForm({
      name: "",
      email: "",
      company: "",
      projectType: projectTypes[0],
      budget: budgetRanges[1],
      message: "",
    });
    setErrors({});
    setStatus("idle");
  };

  return (
    <section id="contact" className="relative py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-6">
        {/* Terminal Window Wrapper */}
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-elev">
          {/* Terminal Title Bar */}
          <div className="flex items-center justify-between border-b border-line bg-muted/40 px-6 py-3.5">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-line" />
              <span className="h-3 w-3 rounded-full bg-line" />
              <span className="h-3 w-3 rounded-full bg-accent" />
              <span className="ml-3 font-mono-tight text-xs uppercase tracking-[0.2em] text-ink-soft">
                tejaura · project_scoping_terminal
              </span>
            </div>
            <span className="flex items-center gap-1.5 font-mono-tight text-xs text-accent font-semibold">
              <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse-glow" />
              <span>session.active</span>
            </span>
          </div>

          <div className="grid lg:grid-cols-12 gap-0">
            {/* Left Column: Scope Info & Commitments */}
            <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-line bg-muted/20 p-8 md:p-10">
              <div className="font-mono-tight text-xs uppercase tracking-[0.2em] text-accent font-bold">
                $ initiate_project()
              </div>

              <h2 className="mt-3 font-display text-3xl font-bold leading-tight text-ink">
                Let's scope your technical roadmap.
              </h2>

              <p className="mt-4 text-sm leading-relaxed text-ink-soft">
                Describe your requirements, system constraints, or product vision. Our principal
                architects will evaluate your brief and respond within one business day with concrete
                scoping notes and next steps.
              </p>

              <div className="mt-8 space-y-4 font-mono-tight text-xs border-t border-line pt-6">
                <div className="flex items-center justify-between border-b border-dashed border-line pb-2.5">
                  <span className="flex items-center gap-2 text-ink-soft">
                    <Clock className="h-3.5 w-3.5 text-accent" />
                    <span>Response Time</span>
                  </span>
                  <span className="font-semibold text-ink">&lt; 24 Hours</span>
                </div>

                <div className="flex items-center justify-between border-b border-dashed border-line pb-2.5">
                  <span className="flex items-center gap-2 text-ink-soft">
                    <Calendar className="h-3.5 w-3.5 text-accent" />
                    <span>Kickoff Window</span>
                  </span>
                  <span className="font-semibold text-ink">Within 2 Weeks</span>
                </div>

                <div className="flex items-center justify-between border-b border-dashed border-line pb-2.5">
                  <span className="flex items-center gap-2 text-ink-soft">
                    <Globe className="h-3.5 w-3.5 text-accent" />
                    <span>Working Model</span>
                  </span>
                  <span className="font-semibold text-ink">Fixed Sprint / Dedicated</span>
                </div>

                <div className="flex items-center justify-between pb-1">
                  <span className="flex items-center gap-2 text-ink-soft">
                    <Sparkles className="h-3.5 w-3.5 text-accent" />
                    <span>NDA & IP Ownership</span>
                  </span>
                  <span className="font-semibold text-ink">100% Client Owned</span>
                </div>
              </div>
            </div>

            {/* Right Column: Interactive Inquiry Form */}
            <div className="lg:col-span-7 p-8 md:p-10">
              {status === "success" ? (
                <div className="flex flex-col items-start justify-center py-8 animate-fade-in">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent shadow-glow text-ink">
                    <CheckCircle2 className="h-7 w-7" />
                  </div>

                  <h3 className="mt-6 font-display text-2xl font-bold text-ink">
                    Inquiry Transmitted Successfully.
                  </h3>

                  <p className="mt-3 max-w-lg text-sm leading-relaxed text-ink-soft">
                    Thank you, <span className="font-semibold text-ink">{form.name}</span>! Your
                    project brief for <span className="font-semibold text-ink">{form.projectType}</span> has
                    been securely logged. A principal engineer from our team will review the parameters and reach out to{" "}
                    <span className="font-semibold text-ink">{form.email}</span> within 24 hours.
                  </p>

                  <div className="mt-6 rounded-xl border border-line bg-muted/40 p-4 font-mono-tight text-xs space-y-1.5 w-full max-w-md">
                    <div className="text-ink-soft">Reference ID: <span className="text-ink font-bold">TEJ-{Date.now().toString(36).toUpperCase()}</span></div>
                    <div className="text-ink-soft">Target Budget: <span className="text-ink">{form.budget}</span></div>
                    <div className="text-accent font-semibold">Status: In Review Queue · Priority Normal</div>
                  </div>

                  <button
                    type="button"
                    onClick={handleReset}
                    className="mt-8 inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-5 py-2.5 font-mono-tight text-xs font-semibold text-ink transition-colors hover:border-ink/40 hover:bg-muted"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-accent" />
                    <span>Submit Another Project Brief</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-6">
                  {/* Name and Email */}
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <label className="block font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        Your Full Name <span className="text-accent">*</span>
                      </label>
                      <input
                        type="text"
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="Ada Lovelace"
                        className="w-full rounded-lg border border-line bg-background px-4 py-2.5 text-sm text-ink placeholder:text-ink-soft/60 focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 transition-all"
                      />
                      {errors.name && (
                        <p className="mt-1 text-xs text-red-500 font-mono-tight">{errors.name}</p>
                      )}
                    </div>

                    <div>
                      <label className="block font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                        Work Email <span className="text-accent">*</span>
                      </label>
                      <input
                        type="email"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="ada@company.com"
                        className="w-full rounded-lg border border-line bg-background px-4 py-2.5 text-sm text-ink placeholder:text-ink-soft/60 focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 transition-all"
                      />
                      {errors.email && (
                        <p className="mt-1 text-xs text-red-500 font-mono-tight">{errors.email}</p>
                      )}
                    </div>
                  </div>

                  {/* Company */}
                  <div>
                    <label className="block font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                      Company / Organization (Optional)
                    </label>
                    <input
                      type="text"
                      value={form.company}
                      onChange={(e) => setForm({ ...form, company: e.target.value })}
                      placeholder="Acme Corp, Series A Startup, etc."
                      className="w-full rounded-lg border border-line bg-background px-4 py-2.5 text-sm text-ink placeholder:text-ink-soft/60 focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 transition-all"
                    />
                  </div>

                  {/* Project Type Chips */}
                  <div>
                    <label className="block font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                      Project Type
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {projectTypes.map((pt) => (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => setForm({ ...form, projectType: pt })}
                          className={`rounded-lg px-3 py-1.5 font-mono-tight text-xs transition-all ${
                            form.projectType === pt
                              ? "bg-ink text-background shadow-soft font-semibold"
                              : "border border-line bg-background text-ink-soft hover:border-ink/40 hover:text-ink"
                          }`}
                        >
                          {pt}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Budget Selector Chips */}
                  <div>
                    <label className="block font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                      Target Budget
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {budgetRanges.map((b) => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => setForm({ ...form, budget: b })}
                          className={`rounded-lg px-3 py-1.5 font-mono-tight text-xs transition-all ${
                            form.budget === b
                              ? "bg-ink text-background shadow-soft font-semibold"
                              : "border border-line bg-background text-ink-soft hover:border-ink/40 hover:text-ink"
                          }`}
                        >
                          {b}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Message */}
                  <div>
                    <label className="block font-mono-tight text-[0.68rem] uppercase tracking-[0.18em] text-ink-soft mb-2">
                      Project Overview & Target Goals <span className="text-accent">*</span>
                    </label>
                    <textarea
                      rows={4}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                      placeholder="What is the problem space? What architectural constraints or deadline are you working with?"
                      className="w-full resize-none rounded-lg border border-line bg-background px-4 py-2.5 text-sm text-ink placeholder:text-ink-soft/60 focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 transition-all"
                    />
                    {errors.message && (
                      <p className="mt-1 text-xs text-red-500 font-mono-tight">{errors.message}</p>
                    )}
                  </div>

                  {/* Submit Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
                    <span className="font-mono-tight text-[0.68rem] text-ink-soft uppercase tracking-[0.16em]">
                      SSL 256-bit Encrypted Transmission
                    </span>

                    <button
                      type="submit"
                      disabled={status === "submitting"}
                      className="group inline-flex items-center gap-2 rounded-lg bg-ink px-6 py-3 text-sm font-semibold text-background shadow-soft transition-all hover:-translate-y-0.5 hover:shadow-elev disabled:opacity-60"
                    >
                      <span>{status === "submitting" ? "Transmitting Brief…" : "Transmit Project Brief"}</span>
                      <ArrowRight className="h-4 w-4 text-accent transition-transform group-hover:translate-x-1" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
