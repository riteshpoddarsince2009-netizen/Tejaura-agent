import { useState } from "react";

const services = [
  {
    id: "web",
    title: "Custom Web Development",
    summary: "Bespoke web platforms engineered for scale.",
    capabilities: ["SSR & edge rendering", "Type-safe full-stack", "Design systems", "PWA & offline"],
    arch: "Next.js · React · Edge · CDN",
  },
  {
    id: "backend",
    title: "Backend Engineering",
    summary: "Robust services with predictable behavior under load.",
    capabilities: ["Concurrency models", "Domain-driven services", "Observability", "Queues & jobs"],
    arch: "Spring Boot · Node · gRPC · Kafka",
  },
  {
    id: "api",
    title: "REST API Development",
    summary: "Versioned, documented, contract-tested APIs.",
    capabilities: ["OpenAPI 3.1", "Idempotency keys", "Pagination & cursors", "Rate limiting"],
    arch: "OpenAPI · OAuth2 · JWT · Webhooks",
  },
  {
    id: "saas",
    title: "SaaS Platforms",
    summary: "Multi-tenant products from zero to launch.",
    capabilities: ["Tenancy isolation", "Billing & metering", "RBAC & SSO", "Audit trails"],
    arch: "Postgres RLS · Stripe · SAML · SCIM",
  },
  {
    id: "db",
    title: "Database Architecture",
    summary: "Schemas that age well and queries that scale.",
    capabilities: ["Normalization & sharding", "Index strategy", "Migrations", "Read replicas"],
    arch: "Postgres · MongoDB · MySQL · Redis",
  },
  {
    id: "system",
    title: "System Design",
    summary: "Architectures that survive contact with production.",
    capabilities: ["Event-driven design", "CAP trade-offs", "Caching strategy", "Failure modes"],
    arch: "Microservices · CQRS · Event sourcing",
  },
  {
    id: "enterprise",
    title: "Enterprise Software",
    summary: "Critical line-of-business systems, hardened.",
    capabilities: ["SSO & directory sync", "Compliance posture", "Workflow engines", "Data exports"],
    arch: "Java · Spring · Kafka · Vault",
  },
  {
    id: "ops",
    title: "Maintenance & Support",
    summary: "Long-term ownership: SLAs, on-call, evolution.",
    capabilities: ["24/7 monitoring", "Incident response", "Performance audits", "Continuous delivery"],
    arch: "OpenTelemetry · Grafana · CI/CD",
  },
];

export function Services() {
  return (
    <SectionShell
      id="services"
      eyebrow="capabilities"
      title={
        <>
          Engineering services,
          <br />
          <span className="text-ink-soft">scoped like infrastructure.</span>
        </>
      }
      lead="Every engagement is a contract: scope, architecture, SLAs. We deliver software, not slides."
    >
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {services.map((s, i) => (
          <ServiceCard key={s.id} service={s} index={i} />
        ))}
      </div>
    </SectionShell>
  );
}

function ServiceCard({ service, index }: { service: (typeof services)[number]; index: number }) {
  const [hover, setHover] = useState(false);
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="group relative flex min-h-[280px] flex-col justify-between bg-surface-elev p-6 transition-colors hover:bg-background"
    >
      <div className="flex items-start justify-between">
        <span className="font-mono-tight text-[0.7rem] text-ink-soft">
          0{index + 1}
        </span>
        <span
          className={`h-1.5 w-1.5 rounded-full bg-accent transition-all ${
            hover ? "opacity-100 scale-150" : "opacity-40"
          }`}
        />
      </div>

      <div className="mt-8">
        <h3 className="font-display text-lg leading-tight text-ink">{service.title}</h3>
        <p className="mt-2 text-sm text-ink-soft">{service.summary}</p>
      </div>

      <div className="relative mt-6 h-[88px] overflow-hidden">
        <div
          className={`absolute inset-0 transition-all duration-500 ${
            hover ? "-translate-y-2 opacity-0" : "translate-y-0 opacity-100"
          }`}
        >
          <div className="font-mono-tight text-[0.65rem] uppercase tracking-[0.15em] text-ink-soft">
            stack
          </div>
          <div className="mt-1 font-mono-tight text-xs text-ink">{service.arch}</div>
        </div>
        <ul
          className={`absolute inset-0 space-y-1.5 transition-all duration-500 ${
            hover ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
          }`}
        >
          {service.capabilities.map((c) => (
            <li key={c} className="flex items-center gap-2 text-xs text-ink">
              <span className="h-px w-3 bg-accent" />
              {c}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function SectionShell({
  id,
  eyebrow,
  title,
  lead,
  children,
}: {
  id?: string;
  eyebrow: string;
  title: React.ReactNode;
  lead?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="relative py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-6">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <div className="chip">/ {eyebrow}</div>
            <h2 className="mt-6 font-display text-[clamp(2rem,4vw,3.25rem)] leading-[1.02] tracking-tight text-ink text-balance">
              {title}
            </h2>
            {lead && (
              <p className="mt-6 max-w-md text-base text-ink-soft text-pretty">
                {lead}
              </p>
            )}
          </div>
          <div className="md:col-span-7">{children}</div>
        </div>
      </div>
    </section>
  );
}
