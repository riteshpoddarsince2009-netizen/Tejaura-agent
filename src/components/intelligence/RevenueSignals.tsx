import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Bell, BellRing, Plus, TrendingUp } from 'lucide-react';
import { controlPlaneApi } from '../../api/client.ts';
import type {
  RevenueEventItem,
  RevenueEventType,
  RevenueProvider,
  RevenueSummaryItem,
} from '../../types/controlPlane.ts';
import { formatTimestamp } from '../formatters.ts';

const PROVIDER_LABEL: Record<RevenueProvider, string> = {
  payoneer: 'Payoneer',
  stripe: 'Stripe',
  manual: 'Manual',
};

const EVENT_PRIORITY: Record<RevenueEventType, number> = {
  payment_received: 100,
  subscription_payment: 95,
  payout: 60,
  refund: 40,
  fee: 20,
};

const NOTIFICATION_TYPES = new Set<RevenueEventType>([
  'payment_received',
  'subscription_payment',
]);

function formatMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`;
  }
}

function eventLabel(event: RevenueEventItem): string {
  switch (event.event_type) {
    case 'payment_received':
      return 'Payment received';
    case 'subscription_payment':
      return 'Subscription payment';
    case 'payout':
      return 'Payout';
    case 'refund':
      return 'Refund';
    case 'fee':
      return 'Provider fee';
  }
}

function sortByRevenuePriority(events: RevenueEventItem[]): RevenueEventItem[] {
  return [...events].sort((a, b) => {
    const priority = EVENT_PRIORITY[b.event_type] - EVENT_PRIORITY[a.event_type];
    if (priority !== 0) return priority;
    return new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime();
  });
}

function summaryTotal(summary: RevenueSummaryItem | null): string {
  if (!summary || summary.by_currency.length === 0) return '—';
  return summary.by_currency
    .slice(0, 2)
    .map((item) => formatMoney(item.total_received_minor, item.currency))
    .join(' · ');
}

export function RevenueSignals({ onOpenActivity }: { onOpenActivity?: () => void }) {
  const [events, setEvents] = useState<RevenueEventItem[]>([]);
  const [summary, setSummary] = useState<RevenueSummaryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [provider, setProvider] = useState<RevenueProvider>('payoneer');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [description, setDescription] = useState('');

  const seenRef = useRef<Set<string>>(new Set());
  const initialisedRef = useRef(false);

  const notifyPayment = useCallback((event: RevenueEventItem) => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted' ||
      !NOTIFICATION_TYPES.has(event.event_type)
    ) {
      return;
    }
    new Notification(`${eventLabel(event)} · ${PROVIDER_LABEL[event.provider]}`, {
      body: `${formatMoney(event.amount_minor, event.currency)}${
        event.description ? ` — ${event.description}` : ''
      }`,
      tag: event.event_id,
    });
  }, []);

  const load = useCallback(async () => {
    try {
      const result = await controlPlaneApi.listRevenueEvents(20);
      const next = result.data.events;
      const payments = next.filter((event) => NOTIFICATION_TYPES.has(event.event_type));
      if (initialisedRef.current) {
        for (const payment of payments) {
          if (!seenRef.current.has(payment.event_id)) notifyPayment(payment);
        }
      }
      for (const event of next) seenRef.current.add(event.event_id);
      initialisedRef.current = true;
      setEvents(next);
      setSummary(result.data.summary);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load revenue signals.');
    } finally {
      setLoading(false);
    }
  }, [notifyPayment]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    setAlertsEnabled(Notification.permission === 'granted');
  }, []);

  async function enableAlerts() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotice('This browser does not support payment alerts.');
      return;
    }
    const permission = await Notification.requestPermission();
    setAlertsEnabled(permission === 'granted');
    setNotice(
      permission === 'granted'
        ? 'Payment alerts enabled for this browser.'
        : 'Payment alerts were not enabled.',
    );
  }

  async function submitPayment(event: FormEvent) {
    event.preventDefault();
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a positive payment amount.');
      return;
    }
    const code = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) {
      setError('Currency must be a three-letter ISO code.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await controlPlaneApi.recordRevenueEvent({
        provider,
        event_type: 'payment_received',
        amount_minor: Math.round(parsed * 100),
        currency: code,
        description: description.trim() || undefined,
      });
      if (result.data.duplicate) {
        setNotice('That payment was already recorded.');
      } else {
        setNotice('Payment recorded. It will rank above routine activity.');
      }
      setAmount('');
      setDescription('');
      setFormOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record the payment.');
    } finally {
      setBusy(false);
    }
  }

  const ranked = sortByRevenuePriority(events);

  return (
    <section
      aria-label="Revenue signals"
      className="w-full max-w-2xl border border-line bg-surface/40"
    >
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-jade" aria-hidden="true" />
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
              Revenue signals
            </p>
            <p className="mt-0.5 text-xs font-medium text-ivory">
              {summary?.payment_count ?? 0} payment
              {(summary?.payment_count ?? 0) === 1 ? '' : 's'} ·{' '}
              <span className="text-jade">{summaryTotal(summary)}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void enableAlerts()}
            className="inline-flex min-h-[36px] items-center gap-1.5 border border-line px-2.5 text-[10px] font-medium text-muted transition-colors hover:border-jade/40 hover:text-ivory"
          >
            {alertsEnabled ? (
              <BellRing className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
            ) : (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {alertsEnabled ? 'Alerts on' : 'Enable alerts'}
          </button>
          <button
            type="button"
            onClick={() => setFormOpen((value) => !value)}
            className="inline-flex min-h-[36px] items-center gap-1.5 border border-jade/35 bg-[#0f1816] px-2.5 text-[10px] font-medium text-jade"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Log payment
          </button>
        </div>
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void submitPayment(e)}
          className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3 sm:grid-cols-[1fr_1fr_1fr_2fr_auto]"
        >
          <label className="text-[10px] text-quiet">
            Provider
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as RevenueProvider)}
              className="mt-1 w-full min-h-[36px] border border-line-strong bg-ink px-2 text-xs text-ivory"
            >
              <option value="payoneer">Payoneer</option>
              <option value="stripe">Stripe</option>
              <option value="manual">Manual</option>
            </select>
          </label>
          <label className="text-[10px] text-quiet">
            Amount
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              placeholder="125.00"
              className="mt-1 w-full min-h-[36px] border border-line-strong bg-ink px-2 text-xs text-ivory placeholder:text-quiet"
            />
          </label>
          <label className="text-[10px] text-quiet">
            Currency
            <input
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              maxLength={3}
              className="mt-1 w-full min-h-[36px] border border-line-strong bg-ink px-2 font-mono text-xs uppercase text-ivory"
            />
          </label>
          <label className="col-span-2 text-[10px] text-quiet sm:col-span-1">
            Description
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Client retainer"
              className="mt-1 w-full min-h-[36px] border border-line-strong bg-ink px-2 text-xs text-ivory placeholder:text-quiet"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="col-span-2 min-h-[36px] self-end border border-jade bg-jade px-3 text-[10px] font-semibold text-ink disabled:opacity-50 sm:col-span-1"
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="border-b border-rust/30 px-4 py-2 text-[11px] text-rust">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="border-b border-jade/25 px-4 py-2 text-[11px] text-jade">
          {notice}
        </p>
      )}

      {loading && events.length === 0 ? (
        <div className="h-20 animate-pulse bg-surface" />
      ) : ranked.length === 0 ? (
        <div className="px-4 py-5 text-[11px] text-quiet">
          No payment events yet. Log a payment or connect a Payoneer webhook to surface revenue
          here before routine activity.
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {ranked.slice(0, 4).map((event) => {
            const isPayment = NOTIFICATION_TYPES.has(event.event_type);
            return (
              <li key={event.event_id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isPayment ? 'bg-jade' : 'bg-quiet'
                      }`}
                      aria-hidden="true"
                    />
                    <p className="truncate text-xs font-medium text-ivory">
                      {eventLabel(event)} · {PROVIDER_LABEL[event.provider]}
                    </p>
                  </div>
                  <p className="mt-1 truncate text-[11px] text-quiet">
                    {event.description || event.external_id} · {formatTimestamp(event.occurred_at)}
                  </p>
                </div>
                <p
                  className={`shrink-0 font-mono text-xs tabular-nums ${
                    isPayment ? 'text-jade' : 'text-muted'
                  }`}
                >
                  {formatMoney(event.amount_minor, event.currency)}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex items-center justify-between border-t border-line px-4 py-2">
        <p className="text-[10px] text-quiet">
          Payments are ranked above routine activity and are read-only evidence.
        </p>
        <button
          type="button"
          onClick={onOpenActivity}
          aria-label="Open activity"
          className="inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-ivory"
        >
          Activity
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
