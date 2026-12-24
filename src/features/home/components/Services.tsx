import React, { useState } from "react";
import { ArrowRight, Check } from "lucide-react";

export type ServiceItem = {
  id: string;
  number: string;
  title: string;
  summary: string;
  capabilities: string[];
  arch: string;
};

export const services: ServiceItem[] = [
  {
    id: "web",
    number: "01",
    title: "Custom Web Development",
    summary: "Bespoke high-performance web platforms engineered for zero layout shift and sub-second load times.",
    capabilities: ["Server-Side Rendering & Edge Delivery", "Type-Safe Full-Stack Contracts", "Design Systems & Component Libraries", "Offline PWA & Local Caching"],
    arch: "Next.js · React 19 · TypeScript · Vite · Tailwind",
  },
  {
    id: "backend",
    number: "02",
    title: "Backend Engineering",
    summary: "Robust distributed services with predictable throughput, graceful degradation, and load resilience.",
    capabilities: ["Non-Blocking Concurrency Models", "Domain-Driven Service Decomposition", "Distributed Tracing & Metrics", "Message Queues & Background Workers"],
    arch: "Node.js · Java / Spring Boot · gRPC · Kafka",
  },
  {
    id: "api",
    number: "03",
    title: "REST & Streaming APIs",
    summary: "Versioned, strictly contract-tested APIs designed for developer ergonomics and high concurrency.",
    capabilities: ["OpenAPI 3.1 & Schema Validation", "Idempotency Keys & Replay Safety", "Cursor-Based Pagination", "Adaptive Rate Limiting & Auth Gates"],
    arch: "OpenAPI · OAuth 2.0 · JWT · WebSocket · Webhooks",
  },
  {
    id: "saas",
    number: "04",
    title: "Multi-Tenant SaaS Platforms",
    summary: "Complete SaaS systems built from foundational architecture to global payment integration.",
    capabilities: ["Row-Level Security & Tenant Isolation", "Tiered Billing & Usage Metering", "SAML SSO & Fine-Grained RBAC", "Immutable Security Audit Trails"],
    arch: "PostgreSQL RLS · Stripe Billing · SCIM · Redis",
  },
  {
    id: "db",
    number: "05",
    title: "Database Architecture",
    summary: "Schemas engineered to age reliably, index strategies that eliminate locks, and queries that scale.",
    capabilities: ["Relational Normalization & Sharding", "Compound Index Strategy & Query Plans", "Zero-Downtime Schema Migrations", "Read Replica Pools & Caching"],
    arch: "PostgreSQL · MongoDB · Redis · Cloud SQL",
  },
  {
    id: "system",
    number: "06",
    title: "System Design & ADRs",
    summary: "Architectures that survive real production traffic with documented Architectural Decision Records.",
    capabilities: ["Event-Driven Microservices", "CAP Trade-off Navigation", "Multi-Tier Caching Invalidation", "Chaos Engineering & Failover Modes"],
    arch: "Microservices · Event Sourcing · CQRS · Redis",
  },
  {
    id: "enterprise",
    number: "07",
    title: "Enterprise Software Hardening",
    summary: "Critical line-of-business systems engineered for rigorous security compliance and governance.",
    capabilities: ["Active Directory / LDAP Sync", "SOC2 & ISO 27001 Controls", "Workflow Automation Engines", "Secure Bulk Data Import / Export"],
    arch: "Enterprise Java · Spring Cloud · Vault · Docker",
  },
  {
    id: "ops",
    number: "08",
    title: "Cloud Ops & SLA Maintenance",
    summary: "Long-term operational stewardship with guaranteed uptime agreements and dedicated response times.",
    capabilities: ["24/7 Health Monitoring & Alerting", "Proactive SLO Incident Response", "Automated Load Testing & Audits", "Continuous Delivery Automation"],
    arch: "OpenTelemetry · Grafana · Docker · CI/CD",
  },
];

export function Services() {
  const [selectedService, setSelectedService] = useState<string | null>(null);

  return (
    <SectionShell
      id="services"
      eyebrow="Capabilities"
      title={
        <>
          Engineering services,
          <br />
          <span className="text-ink-soft">scoped like infrastructure.</span>
        </>
      }
      lead="Every client engagement is a transparent contract: scope, architecture, and SLA guarantees. We ship real software, not slideware."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {services.map((s) => (
          <ServiceCard
            key={s.id}
            service={s}
            isSelected={selectedService === s.id}
            onToggle={() => setSelectedService(selectedService === s.id ? null : s.id)}
          />
        ))}
      </div>
    </SectionShell>
  );
}

function ServiceCard({
  service,
  isSelected,
  onToggle,
}: {
  service: ServiceItem;
  isSelected: boolean;
  onToggle: () => void;
}) {
  const [hover, setHover] = useState(false);
  const showDetails = isSelected || hover;

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={onToggle}
      className={`group relative flex min-h-[300px] flex-col justify-between rounded-xl border p-6 transition-all cursor-pointer ${
        showDetails
          ? "border-ink/40 bg-surface shadow-elev -translate-y-1"
          : "border-line bg-surface hover:border-ink/30 hover:shadow-soft"
      }`}
    >
      {/* Card Header: Number & Indicator */}
      <div className="flex items-center justify-between">
        <span className="font-mono-tight text-xs font-semibold text-ink-soft">
          {service.number}.
        </span>
        <span
          className={`h-2 w-2 rounded-full transition-all ${
            showDetails ? "bg-accent scale-125 shadow-glow" : "bg-line"
          }`}
        />
      </div>

      {/* Title & Summary */}
      <div className="mt-4">
        <h3 className="font-display text-lg font-bold leading-tight text-ink">
          {service.title}
        </h3>
        <p className="mt-2 text-xs leading-relaxed text-ink-soft">
          {service.summary}
        </p>
      </div>

      {/* Dynamic Flip: Architecture vs Capabilities */}
      <div className="mt-5 border-t border-line/80 pt-4">
        <div className="mb-1.5 flex items-center justify-between text-[0.68rem] font-mono-tight uppercase tracking-[0.16em] text-ink-soft">
          <span>{showDetails ? "Key Deliverables" : "Tech Stack"}</span>
          <span className="text-accent">{showDetails ? "Expanded" : "Hover / Tap"}</span>
        </div>

        {showDetails ? (
          <ul className="space-y-1.5 animate-fade-in">
            {service.capabilities.map((c) => (
              <li key={c} className="flex items-start gap-1.5 text-xs text-ink">
                <Check className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                <span className="leading-snug">{c}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="font-mono-tight text-xs text-ink font-medium leading-relaxed">
            {service.arch}
          </p>
        )}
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
    <section id={id} className="relative py-20 md:py-28 border-t border-line/60">
      <div className="mx-auto max-w-7xl px-6">
        <div className="mb-12 max-w-3xl">
          <div className="chip mb-4">
            <span>/</span>
            <span>{eyebrow}</span>
          </div>
          <h2 className="font-display text-[clamp(2rem,3.8vw,3.2rem)] leading-[1.08] tracking-tight text-ink">
            {title}
          </h2>
          {lead && (
            <p className="mt-4 text-base md:text-lg leading-relaxed text-ink-soft">
              {lead}
            </p>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}
