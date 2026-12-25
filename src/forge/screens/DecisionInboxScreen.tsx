import { useMemo, useState } from 'react';
import { CheckCircle2, Clock3, FileText, ShieldCheck } from 'lucide-react';

import { SAMPLE_DECISIONS } from '../decision-data.ts';
import { Button, SampleBadge, cn } from '../components/Ui.tsx';

interface DecisionInboxScreenProps {
  onToast: (message: string) => void;
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'proposed', label: 'Needs owner' },
  { id: 'decided', label: 'Decided' },
] as const;

export function DecisionInboxScreen({ onToast }: DecisionInboxScreenProps) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [selectedId, setSelectedId] = useState(SAMPLE_DECISIONS[0]!.id);

  const visible = useMemo(
    () => SAMPLE_DECISIONS.filter((decision) => filter === 'all' || decision.status === filter),
    [filter],
  );
  const selected =
    SAMPLE_DECISIONS.find((decision) => decision.id === selectedId) ?? visible[0] ?? SAMPLE_DECISIONS[0]!;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 18, alignItems: 'start' }}>
      <section aria-label="Decision inbox">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <p className="tj-eyebrow">Owner record</p>
            <h1 style={{ fontFamily: 'var(--tj-font-display)', fontSize: 30, fontWeight: 400, letterSpacing: '-0.03em', margin: '2px 0 4px' }}>
              Decision inbox
            </h1>
            <p className="tj-body-copy" style={{ fontSize: 11 }}>A decision is a record, not a chat reply. Every option carries evidence.</p>
          </div>
          <SampleBadge />
        </div>

        <div className="tj-segmented" aria-label="Decision filter" style={{ marginTop: 14 }}>
          {FILTERS.map((item) => (
            <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              {item.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
          {visible.map((decision) => (
            <button
              key={decision.id}
              type="button"
              className={cn('tj-module-row', decision.id === selected.id && 'is-active')}
              onClick={() => setSelectedId(decision.id)}
              style={{ textAlign: 'left' }}
            >
              <span>
                <h3>{decision.question}</h3>
                <p>{decision.options.length} options · {decision.reversibility} · recommendation: {decision.options.find((option) => option.id === decision.recommendation)?.label}</p>
                <small>{decision.status === 'decided' ? decision.decided : 'Waiting for the owner'}</small>
              </span>
              <span className={cn('tj-module-state', decision.status === 'decided' ? 'is-operational' : 'is-tested')}>
                {decision.status === 'decided' ? 'Decided' : 'Owner'}
              </span>
            </button>
          ))}
          {visible.length === 0 && <p className="tj-empty-note">No decision matches this filter.</p>}
        </div>
      </section>

      <aside aria-label="Selected decision" style={{ border: '1px solid var(--tj-line)', borderRadius: 12, padding: 16, background: 'var(--tj-surface)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span className={cn('tj-module-state', selected.status === 'decided' ? 'is-operational' : 'is-tested')}>
            {selected.status === 'decided' ? 'Decided' : 'Needs owner'}
          </span>
          {selected.status === 'decided' ? <CheckCircle2 size={16} aria-hidden="true" /> : <Clock3 size={16} aria-hidden="true" />}
        </div>
        <h2 style={{ fontFamily: 'var(--tj-font-display)', fontSize: 22, fontWeight: 400, margin: '10px 0 6px' }}>{selected.question}</h2>
        <p className="tj-body-copy" style={{ fontSize: 11 }}>
          Reversibility: <strong>{selected.reversibility}</strong>. Recommendation: <strong>{selected.options.find((option) => option.id === selected.recommendation)?.label}</strong>.
        </p>

        <p className="tj-control-label" style={{ marginTop: 14 }}>Options</p>
        <div style={{ display: 'grid', gap: 8 }}>
          {selected.options.map((option) => (
            <div key={option.id} style={{ border: '1px solid var(--tj-line)', borderRadius: 9, padding: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong>{option.label}</strong>
                <span className="tj-mono" style={{ fontSize: 10 }}>{Math.round(option.confidence * 100)}% · {option.cost}</span>
              </div>
              <p className="tj-body-copy" style={{ fontSize: 10, marginTop: 4 }}>{option.impact}</p>
              <div className="tj-tag-row" style={{ marginTop: 6 }}>
                {option.evidence.map((ref) => (
                  <span className="tj-tag" key={ref}><FileText size={10} aria-hidden="true" /> {ref}</span>
                ))}
              </div>
            </div>
          ))}
        </div>

        {selected.outcome && (
          <div style={{ marginTop: 14, borderTop: '1px solid var(--tj-line)', paddingTop: 10 }}>
            <p className="tj-control-label">Observed outcome</p>
            <p className="tj-body-copy" style={{ fontSize: 11 }}>{selected.outcome}</p>
          </div>
        )}

        <div className="tj-inline-actions" style={{ marginTop: 14 }}>
          {selected.status === 'proposed' ? (
            <Button
              variant="primary"
              onClick={() => onToast('Sample only — owner decisions are recorded by the control-plane decision route.')}
            >
              <ShieldCheck size={13} /> Review as owner
            </Button>
          ) : (
            <Button variant="quiet" onClick={() => onToast('This decision is immutable. A correction would be a new record.')}>
              Immutable record
            </Button>
          )}
        </div>
      </aside>
    </div>
  );
}
