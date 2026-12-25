export type MissionIntentKind =
  | 'build'
  | 'research'
  | 'design'
  | 'analyse'
  | 'continue';

export interface MissionIntent {
  kind: MissionIntentKind;
  name: string;
  objective: string;
}

const MISSION_PATTERNS: Array<{ kind: MissionIntentKind; pattern: RegExp }> = [
  { kind: 'build', pattern: /^(build|create|launch|start|make)\b/i },
  { kind: 'research', pattern: /^(research|investigate|explore|scan)\b/i },
  { kind: 'design', pattern: /^(design|redesign|rebrand)\b/i },
  { kind: 'analyse', pattern: /^(analyse|analyze|assess|review)\b/i },
  { kind: 'continue', pattern: /^(continue|resume)\b/i },
];

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .map((word) => (word.length > 0 ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join(' ');
}

export function deriveMissionName(text: string): string {
  const stripped = text
    .replace(
      /^(build|create|launch|start|make|design|redesign|rebrand|research|investigate|explore|scan|analyse|analyze|assess|review|continue|resume)\s+/i,
      '',
    )
    .replace(/^(a|an|the)\s+/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!stripped) return 'New mission';
  const words = stripped.split(/\s+/).slice(0, 8).join(' ');
  return titleCase(words);
}

export function detectMissionIntent(text: string): MissionIntent | null {
  const objective = text.trim();
  if (objective.length < 10) return null;
  const match = MISSION_PATTERNS.find(({ pattern }) => pattern.test(objective));
  if (!match) return null;
  return {
    kind: match.kind,
    name: deriveMissionName(objective),
    objective,
  };
}
