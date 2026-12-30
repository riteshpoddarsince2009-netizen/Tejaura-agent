/**
 * Animated software architecture ecosystem.
 * Pure SVG — service nodes, data flows, API edges, deployment topology.
 */
export function ArchitectureDiagram() {
  return (
    <div className="relative rounded-xl border border-line bg-surface-elev p-4 shadow-soft">
      {/* terminal header */}
      <div className="mb-3 flex items-center justify-between border-b border-line pb-3">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
          <span className="h-2.5 w-2.5 rounded-full bg-accent" />
        </div>
        <div className="font-mono-tight text-[0.65rem] uppercase tracking-[0.2em] text-ink-soft">
          system.architecture
        </div>
        <div className="font-mono-tight text-[0.65rem] text-accent">live</div>
      </div>

      <svg viewBox="0 0 420 460" className="w-full h-auto" role="img" aria-label="System architecture diagram">
        <defs>
          <linearGradient id="edge" x1="0" x2="1">
            <stop offset="0" stopColor="#64F55C" stopOpacity="0" />
            <stop offset="0.5" stopColor="#64F55C" stopOpacity="1" />
            <stop offset="1" stopColor="#64F55C" stopOpacity="0" />
          </linearGradient>
          <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#2A3542" strokeWidth="0.6" opacity="0.15" />
          </pattern>
        </defs>

        {/* background hatch panel */}
        <rect x="0" y="0" width="420" height="460" fill="url(#hatch)" opacity="0.4" />

        {/* layer labels */}
        {[
          { y: 60, t: "EDGE" },
          { y: 180, t: "SERVICES" },
          { y: 320, t: "DATA" },
        ].map((l) => (
          <g key={l.t}>
            <line x1="20" y1={l.y} x2="400" y2={l.y} stroke="#2A3542" strokeOpacity="0.1" strokeDasharray="2 4" />
            <text x="22" y={l.y - 6} fontFamily="ui-monospace, monospace" fontSize="9" letterSpacing="2" fill="#2A3542" fillOpacity="0.45">
              {l.t}
            </text>
          </g>
        ))}

        {/* edges (animated flow) */}
        {[
          { d: "M 90 90 C 90 140, 90 140, 90 165" },
          { d: "M 210 90 C 210 140, 210 140, 210 165" },
          { d: "M 330 90 C 330 140, 330 140, 330 165" },
          { d: "M 90 220 C 90 280, 210 280, 210 305" },
          { d: "M 210 220 C 210 270, 210 270, 210 305" },
          { d: "M 330 220 C 330 280, 210 280, 210 305" },
          { d: "M 210 360 C 210 400, 330 400, 330 405" },
          { d: "M 210 360 C 210 400, 90 400, 90 405" },
        ].map((e, i) => (
          <g key={i}>
            <path d={e.d} stroke="#2A3542" strokeOpacity="0.18" strokeWidth="1" fill="none" />
            <path
              d={e.d}
              stroke="url(#edge)"
              strokeWidth="1.6"
              fill="none"
              strokeDasharray="6 200"
              className="animate-dash-flow"
              style={{ animationDelay: `${i * 0.3}s` }}
            />
          </g>
        ))}

        {/* edge layer nodes */}
        {[
          { x: 90, y: 60, label: "CDN" },
          { x: 210, y: 60, label: "Gateway" },
          { x: 330, y: 60, label: "Auth" },
        ].map((n) => (
          <Node key={n.label} {...n} />
        ))}

        {/* services layer */}
        {[
          { x: 90, y: 192, label: "Web App", accent: true },
          { x: 210, y: 192, label: "API", accent: true },
          { x: 330, y: 192, label: "Worker" },
        ].map((n) => (
          <Node key={n.label} {...n} />
        ))}

        {/* data layer */}
        <Node x={210} y={332} label="Cache" />
        <Node x={90} y={418} label="Postgres" wide />
        <Node x={330} y={418} label="Object Store" wide />

        {/* code fragment */}
        <g transform="translate(20, 240)">
          <rect width="120" height="56" rx="4" fill="#2A3542" />
          <text x="10" y="18" fontFamily="ui-monospace, monospace" fontSize="8" fill="#64F55C">GET /v1/orders</text>
          <text x="10" y="32" fontFamily="ui-monospace, monospace" fontSize="8" fill="#F2F2F2" opacity="0.7">→ 200 OK · 42ms</text>
          <text x="10" y="46" fontFamily="ui-monospace, monospace" fontSize="8" fill="#F2F2F2" opacity="0.4">x-region: eu-west-1</text>
        </g>
      </svg>

      <div className="mt-3 grid grid-cols-3 gap-3 border-t border-line pt-3 font-mono-tight text-[0.65rem] uppercase tracking-[0.15em] text-ink-soft">
        <div>region: eu-west</div>
        <div className="text-center">build #4127</div>
        <div className="text-right text-accent">healthy</div>
      </div>
    </div>
  );
}

function Node({
  x,
  y,
  label,
  accent,
  wide,
}: {
  x: number;
  y: number;
  label: string;
  accent?: boolean;
  wide?: boolean;
}) {
  const w = wide ? 100 : 70;
  const h = 30;
  return (
    <g transform={`translate(${x - w / 2}, ${y - h / 2})`}>
      <rect
        width={w}
        height={h}
        rx="4"
        fill={accent ? "#64F55C" : "#FFFFFF"}
        stroke="#2A3542"
        strokeWidth="1.2"
        strokeOpacity={accent ? "0" : "0.85"}
      />
      <text
        x={w / 2}
        y={h / 2 + 3}
        textAnchor="middle"
        fontFamily="ui-monospace, monospace"
        fontSize="9"
        fill="#2A3542"
        letterSpacing="0.5"
      >
        {label}
      </text>
    </g>
  );
}
