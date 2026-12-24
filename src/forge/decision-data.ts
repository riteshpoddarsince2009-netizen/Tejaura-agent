export interface DecisionOptionView {
  id: string;
  label: string;
  impact: string;
  cost: string;
  confidence: number;
  evidence: string[];
}

export interface DecisionView {
  id: string;
  question: string;
  status: 'proposed' | 'decided';
  reversibility: 'reversible' | 'costly' | 'irreversible';
  recommendation: string;
  options: DecisionOptionView[];
  decided?: string;
  outcome?: string;
}

export const SAMPLE_DECISIONS: DecisionView[] = [
  {
    id: 'dec_channel',
    question: 'Which acquisition channel should we prioritise for Q1?',
    status: 'proposed',
    reversibility: 'reversible',
    recommendation: 'opt_email',
    options: [
      {
        id: 'opt_email',
        label: 'Email',
        impact: 'Higher qualified conversion from the existing list.',
        cost: '$10',
        confidence: 0.72,
        evidence: ['evidence:email-benchmark', 'evidence:list-quality'],
      },
      {
        id: 'opt_social',
        label: 'Social',
        impact: 'Broader reach with weaker attribution.',
        cost: '$20',
        confidence: 0.48,
        evidence: ['evidence:social-reach'],
      },
    ],
  },
  {
    id: 'dec_support_lead',
    question: 'Should we hire a support lead before the next launch?',
    status: 'decided',
    reversibility: 'costly',
    recommendation: 'opt_hire',
    decided: 'Hire a part-time lead, review after 60 days.',
    options: [
      {
        id: 'opt_hire',
        label: 'Hire part-time',
        impact: 'Covers launch load without a full-time commitment.',
        cost: '$2,400 / month',
        confidence: 0.64,
        evidence: ['evidence:ticket-volume', 'evidence:launch-calendar'],
      },
      {
        id: 'opt_wait',
        label: 'Wait',
        impact: 'Keeps cost flat but risks SLA misses.',
        cost: '$0',
        confidence: 0.41,
        evidence: ['evidence:sla-baseline'],
      },
    ],
    outcome: 'SLA response time improved from 9h to 3h in the first month.',
  },
  {
    id: 'dec_rollup',
    question: 'Move analytics to a local nightly rollup?',
    status: 'proposed',
    reversibility: 'irreversible',
    recommendation: 'opt_local',
    options: [
      {
        id: 'opt_local',
        label: 'Local rollup',
        impact: 'Removes a remote dependency and keeps raw data local.',
        cost: '$0',
        confidence: 0.58,
        evidence: ['evidence:storage-fit', 'evidence:local-runtime'],
      },
      {
        id: 'opt_remote',
        label: 'Keep remote',
        impact: 'Less migration work, but data leaves the host.',
        cost: '$40 / month',
        confidence: 0.35,
        evidence: ['evidence:remote-cost'],
      },
    ],
  },
];
