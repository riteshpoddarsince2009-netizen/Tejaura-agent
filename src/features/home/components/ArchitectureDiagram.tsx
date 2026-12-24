import { useState } from "react";

type NodeData = {
  id: string;
  x: number;
  y: number;
  label: string;
  type: string;
  latency: string;
  status: string;
  accent?: boolean;
  wide?: boolean;
};

const nodes: NodeData[] = [
  { id: "cdn", x: 80, y: 55, label: "Edge CDN", type: "Anycast Global", latency: "< 12ms", status: "Active" },
  { id: "gw", x: 210, y: 55, label: "API Gateway", type: "TLS Termination", latency: "< 24ms", status: "Active", accent: true },
  { id: "auth", x: 340, y: 55, label: "OAuth/Auth", type: "JWT Validator", latency: "< 18ms", status: "Active" },
  { id: "web", x: 80, y: 185, label: "Web Core", type: "React / SSR Edge", latency: "< 45ms", status: "Healthy", accent: true },
  { id: "api", x: 210, y: 185, label: "App Services", type: "Spring / Node.js", latency: "< 38ms", status: "Healthy", accent: true },
  { id: "worker", x: 340, y: 185, label: "Async Queue", type: "Kafka / Redis", latency: "< 15ms", status: "Idle" },
  { id: "cache", x: 210, y: 315, label: "Redis Cache", type: "In-Memory LRU", latency: "< 2ms", status: "Operational" },
  { id: "pg", x: 90, y: 410, label: "PostgreSQL DB", type: "HA Sharded Cluster", latency: "< 5ms", status: "Operational", wide: true },
  { id: "s3", x: 330, y: 410, label: "Object Storage", type: "Encrypted S3 Tier", latency: "< 28ms", status: "Operational", wide: true },
];

export function ArchitectureDiagram() {
  const [activeNode, setActiveNode] = useState<NodeData>(nodes[1]);

  return (
    <div className="relative rounded-2xl border border-line bg-surface p-5 shadow-soft transition-all hover:shadow-elev">
      {/* Terminal Title Bar */}
      <div className="mb-4 flex items-center justify-between border-b border-line pb-3.5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
          <span className="h-2.5 w-2.5 rounded-full bg-accent" />
          <span className="ml-2 font-mono-tight text-[0.7rem] uppercase tracking-[0.2em] text-ink-soft">
            System Topology Explorer
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono-tight text-[0.68rem] text-accent">
          <span className="h-2 w-2 rounded-full bg-accent animate-pulse-glow" />
          <span>Interactive</span>
        </div>
      </div>

      {/* SVG Canvas */}
      <svg
        viewBox="0 0 420 460"
        className="w-full h-auto select-none"
        role="img"
        aria-label="System architecture diagram"
      >
        <defs>
          <linearGradient id="edge-glow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#64F55C" stopOpacity="0.1" />
            <stop offset="50%" stopColor="#64F55C" stopOpacity="1" />
            <stop offset="100%" stopColor="#64F55C" stopOpacity="0.1" />
          </linearGradient>
          <pattern id="diag-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="currentColor" strokeWidth="0.75" opacity="0.08" />
          </pattern>
        </defs>

        <rect x="0" y="0" width="420" height="460" fill="url(#diag-hatch)" className="text-ink" />

        {/* Layer horizontal guidelines */}
        {[
          { y: 55, text: "EDGE LAYER" },
          { y: 185, text: "SERVICE LAYER" },
          { y: 315, text: "STATE / CACHE" },
          { y: 410, text: "PERSISTENCE" },
        ].map((layer) => (
          <g key={layer.text}>
            <line
              x1="20"
              y1={layer.y}
              x2="400"
              y2={layer.y}
              stroke="currentColor"
              strokeOpacity="0.12"
              strokeDasharray="2 4"
              className="text-ink"
            />
            <text
              x="22"
              y={layer.y - 7}
              fontFamily="var(--font-mono)"
              fontSize="8.5"
              letterSpacing="1.5"
              fill="currentColor"
              fillOpacity="0.45"
              className="text-ink"
            >
              {layer.text}
            </text>
          </g>
        ))}

        {/* Animated Connecting Flow Lines */}
        {[
          { d: "M 80 85 C 80 135, 80 135, 80 155" },
          { d: "M 210 85 C 210 135, 210 135, 210 155" },
          { d: "M 340 85 C 340 135, 340 135, 340 155" },
          { d: "M 80 215 C 80 270, 210 270, 210 285" },
          { d: "M 210 215 C 210 265, 210 265, 210 285" },
          { d: "M 340 215 C 340 270, 210 270, 210 285" },
          { d: "M 210 345 C 210 380, 90 380, 90 385" },
          { d: "M 210 345 C 210 380, 330 380, 330 385" },
        ].map((e, i) => (
          <g key={i}>
            <path
              d={e.d}
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeWidth="1.2"
              fill="none"
              className="text-ink"
            />
            <path
              d={e.d}
              stroke="url(#edge-glow)"
              strokeWidth="2"
              fill="none"
              strokeDasharray="8 180"
              className="animate-dash-flow"
              style={{ animationDelay: `${i * 0.35}s` }}
            />
          </g>
        ))}

        {/* Nodes */}
        {nodes.map((n) => {
          const isSelected = activeNode.id === n.id;
          const w = n.wide ? 108 : 78;
          const h = 32;

          return (
            <g
              key={n.id}
              transform={`translate(${n.x - w / 2}, ${n.y - h / 2})`}
              onClick={() => setActiveNode(n)}
              className="cursor-pointer transition-transform"
            >
              <rect
                width={w}
                height={h}
                rx="6"
                fill={isSelected ? "#64F55C" : "var(--surface)"}
                stroke={isSelected ? "#2A3542" : "var(--line)"}
                strokeWidth={isSelected ? "1.8" : "1.2"}
                className="transition-colors"
              />
              <text
                x={w / 2}
                y={h / 2 + 3.5}
                textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize="9"
                fontWeight={isSelected ? "600" : "500"}
                fill={isSelected ? "#2A3542" : "var(--ink)"}
                letterSpacing="0.4"
              >
                {n.label}
              </text>
            </g>
          );
        })}

        {/* Floating Telemetry Badge */}
        <g transform="translate(18, 235)">
          <rect width="130" height="54" rx="6" fill="var(--ink)" />
          <text x="12" y="18" fontFamily="var(--font-mono)" fontSize="8.5" fill="#64F55C" fontWeight="bold">
            GET /api/v1/health
          </text>
          <text x="12" y="32" fontFamily="var(--font-mono)" fontSize="8" fill="#F8FAFC" opacity="0.8">
            200 OK · 28ms latency
          </text>
          <text x="12" y="44" fontFamily="var(--font-mono)" fontSize="7.5" fill="#F8FAFC" opacity="0.5">
            Region: ap-south-1
          </text>
        </g>
      </svg>

      {/* Active Node Detail Panel */}
      <div className="mt-4 rounded-xl border border-line bg-muted/30 p-3.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
              Inspecting Node
            </div>
            <div className="mt-0.5 font-display text-sm text-ink font-semibold">
              {activeNode.label} ({activeNode.type})
            </div>
          </div>
          <div className="text-right">
            <div className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
              Response Budget
            </div>
            <div className="mt-0.5 font-mono-tight text-xs text-accent font-semibold">
              {activeNode.latency}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Metrics */}
      <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-line pt-3 font-mono-tight text-[0.65rem] uppercase tracking-[0.16em] text-ink-soft">
        <div>Cluster: Prod-Asia</div>
        <div className="text-center">Nodes: 9 Active</div>
        <div className="text-right text-accent font-semibold">SLO: 99.95%</div>
      </div>
    </div>
  );
}
