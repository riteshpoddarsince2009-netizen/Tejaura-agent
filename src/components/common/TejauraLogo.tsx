import React from "react";

type Props = {
  className?: string;
  showTagline?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
};

/**
 * TEJAU + mirrored green R + A  /  TECHNOLOGIES
 * Pure typographic logo — the mirrored "R" is rendered with a CSS scale flip
 * and tinted with the brand accent (#64F55C).
 */
export function TejauraLogo({ className = "", showTagline = true, size = "md" }: Props) {
  const sizes = {
    sm: { word: "text-lg", tag: "text-[0.55rem]" },
    md: { word: "text-2xl", tag: "text-[0.62rem]" },
    lg: { word: "text-5xl", tag: "text-[0.75rem]" },
    xl: { word: "text-6xl md:text-8xl", tag: "text-sm" },
  }[size];

  return (
    <div className={`inline-flex flex-col items-start leading-none select-none ${className}`}>
      <div className={`font-display tracking-tight ${sizes.word} text-ink flex items-baseline`}>
        <span>TEJAU</span>
        <span
          aria-hidden="true"
          className="inline-block text-accent font-bold"
          style={{ transform: "scaleX(-1)", display: "inline-block" }}
        >
          R
        </span>
        <span>A</span>
      </div>
      {showTagline && (
        <div
          className={`font-mono-tight uppercase tracking-[0.38em] text-ink-soft mt-1.5 ${sizes.tag}`}
        >
          Technologies
        </div>
      )}
    </div>
  );
}
