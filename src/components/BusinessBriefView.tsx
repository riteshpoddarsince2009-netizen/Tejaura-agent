import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Briefcase,
  CheckCircle2,
  Clock,
  Plus,
  Save,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import { controlPlaneApi } from '../api/client.ts';
import type {
  BusinessBriefContent,
  BusinessBriefContextItem,
  BusinessBriefItem,
  BusinessProductItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const TEXT_FIELDS: Array<{
  key: keyof BusinessBriefContent;
  label: string;
  placeholder: string;
}> = [
  { key: 'positioning', label: 'Positioning', placeholder: 'What Tejaura is and who it serves.' },
  { key: 'offer', label: 'Offer', placeholder: 'What the business sells and delivers.' },
  { key: 'pricing', label: 'Pricing', placeholder: 'Approved price ranges and rules.' },
  { key: 'ideal_customer', label: 'Ideal customer', placeholder: 'Who the business serves.' },
  { key: 'differentiators', label: 'Differentiators', placeholder: 'Why customers choose Tejaura.' },
  { key: 'tone_rules', label: 'Tone rules', placeholder: 'Voice, language, and style rules.' },
  { key: 'posting_cadence', label: 'Posting cadence', placeholder: 'Channel cadence and approval rules.' },
  { key: 'escalation_rules', label: 'Escalation rules', placeholder: 'What must go to the owner.' },
  { key: 'refund_policy', label: 'Refund policy', placeholder: 'Refund rules. Owner approval required.' },
  { key: 'shipping_policy', label: 'Shipping policy', placeholder: 'Shipping rules or not applicable.' },
  { key: 'legal_policy', label: 'Legal policy', placeholder: 'Claims, evidence, and legal limits.' },
];

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function statusStyles(status: string): string {
  if (['approved', 'active'].includes(status)) return 'border-jade/40 bg-[#0f1816] text-jade';
  if (['archived', 'retired'].includes(status)) return 'border-line-strong bg-surface text-muted';
  return 'border-amber/40 bg-[#1d1810] text-amber';
}

interface BusinessBriefViewProps {
  initialProductId?: string;
  onProductChange?: (productId: string) => void;
}

export function BusinessBriefView({
  initialProductId = '',
  onProductChange,
}: BusinessBriefViewProps) {
  const [brief, setBrief] = useState<BusinessBriefItem | null>(null);
  const [context, setContext] = useState<BusinessBriefContextItem | null>(null);
  const [products, setProducts] = useState<BusinessProductItem[]>([]);
  const [history, setHistory] = useState<BusinessBriefItem[]>([]);
  const [selectedProduct, setSelectedProduct] = useState(initialProductId);
  const [form, setForm] = useState<BusinessBriefContent | null>(null);
  const [channels, setChannels] = useState('x, youtube, instagram');
  const [bannedClaims, setBannedClaims] = useState('');
  const [kpiTargets, setKpiTargets] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showProductForm, setShowProductForm] = useState(false);
  const [productName, setProductName] = useState('');
  const [productDescription, setProductDescription] = useState('');

  useEffect(() => {
    setSelectedProduct(initialProductId);
  }, [initialProductId]);

  function selectProduct(productId: string) {
    setSelectedProduct(productId);
    onProductChange?.(productId);
  }

  const applyBrief = useCallback((next: BusinessBriefItem | null, defaults: BusinessBriefContent) => {
    const content = next ?? defaults;
    setBrief(next);
    setForm(content);
    setChannels(content.channels.join(', '));
    setBannedClaims(content.banned_claims.join(', '));
    setKpiTargets(content.kpi_targets.join(', '));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [briefResponse, productResponse, historyResponse] = await Promise.all([
        controlPlaneApi.getBusinessBrief(selectedProduct || null),
        controlPlaneApi.listBusinessProducts(),
        controlPlaneApi.listBusinessBriefs(selectedProduct || null, 10),
      ]);
      applyBrief(briefResponse.data.brief, briefResponse.data.defaults);
      setContext(briefResponse.data.context);
      setProducts(productResponse.data.products);
      setHistory(
        historyResponse.data.briefs.filter(
          (item) => (item.product_id ?? '') === selectedProduct,
        ),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the business brief.');
    } finally {
      setLoading(false);
    }
  }, [applyBrief, selectedProduct]);

  useEffect(() => {
    void load();
  }, [load]);

  function updateField(key: keyof BusinessBriefContent, value: string) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await controlPlaneApi.saveBusinessBrief({
        product_id: selectedProduct || null,
        content: {
          ...form,
          channels: splitList(channels),
          banned_claims: splitList(bannedClaims),
          kpi_targets: splitList(kpiTargets),
        },
      });
      setNotice('Draft saved. It is not active until you approve it.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save the business brief.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    if (!brief) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await controlPlaneApi.approveBusinessBrief(brief.brief_id);
      setNotice('Business brief approved. Future work will use this version.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve the business brief.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await controlPlaneApi.createBusinessProduct({
        name: productName.trim(),
        description: productDescription.trim(),
      });
      setProductName('');
      setProductDescription('');
      setShowProductForm(false);
      selectProduct(created.data.product.product_id);
      setNotice('Product created. Add its brief next.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create the product.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ivory flex items-center gap-2">
            <Briefcase className="h-5 w-5 text-jade" aria-hidden="true" />
            Business Brief
          </h2>
          <p className="text-xs text-muted mt-0.5">
            The owner-approved source of truth for offers, pricing, voice, policies, and targets.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowProductForm((prev) => !prev)}
          className="min-h-[44px] inline-flex items-center gap-2 self-start rounded-sm border border-line-strong bg-surface px-4 text-xs font-medium text-ivory hover:bg-surface-2"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Product
        </button>
      </header>

      <div className="rounded-sm border border-jade/30 bg-[#0f1816] p-3 text-xs text-jade flex items-start gap-2">
        <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Privacy guard is active. Never enter UPI IDs, bank or card numbers, government IDs,
          passwords, or personal contact details. Such content is blocked before it is stored or
          sent to any model. TEJAURA has no payment or banking connector.
        </span>
      </div>

      {error && (
        <div role="alert" className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade">
          {notice}
        </div>
      )}

      {showProductForm && (
        <form
          onSubmit={handleCreateProduct}
          className="rounded-sm border border-jade/35 bg-surface p-4 space-y-3"
        >
          <h3 className="text-sm font-semibold text-ivory">New product</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="product-name" className="block text-xs text-muted mb-1">
                Name
              </label>
              <input
                id="product-name"
                required
                minLength={2}
                maxLength={120}
                value={productName}
                onChange={(event) => setProductName(event.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="product-description" className="block text-xs text-muted mb-1">
                Description
              </label>
              <input
                id="product-description"
                maxLength={2000}
                value={productDescription}
                onChange={(event) => setProductDescription(event.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy || productName.trim().length < 2}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-sm bg-ivory px-4 text-xs font-semibold text-ink hover:bg-white disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create product
          </button>
        </form>
      )}

      <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)]">
        <aside
          aria-label="Business brief scope"
          className="rounded-sm border border-line bg-surface p-3 xl:sticky xl:top-24 xl:self-start"
        >
          <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
            Brief scope
          </p>
          <div className="mt-2 space-y-1">
            <button
              type="button"
              onClick={() => selectProduct('')}
              aria-pressed={!selectedProduct}
              className={`w-full rounded-sm border-l-2 px-2.5 py-2 text-left transition-colors ${
                !selectedProduct
                  ? 'border-jade bg-surface-2 ring-1 ring-inset ring-jade/25'
                  : 'border-transparent hover:bg-surface-2/60'
              }`}
            >
              <span className="block text-xs font-medium text-ivory">Company-wide</span>
              <span className="mt-0.5 block text-[10px] text-muted">Default grounding</span>
            </button>
            {products.map((product) => {
              const active = selectedProduct === product.product_id;
              return (
                <button
                  key={product.product_id}
                  type="button"
                  onClick={() => selectProduct(product.product_id)}
                  aria-pressed={active}
                  className={`w-full rounded-sm border-l-2 px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-jade bg-surface-2 ring-1 ring-inset ring-jade/25'
                      : 'border-transparent hover:bg-surface-2/60'
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-ivory">
                      {product.name}
                    </span>
                    <span
                      className={`shrink-0 rounded-sm border px-1 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] ${statusStyles(product.status)}`}
                    >
                      {product.status}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted">
                    {product.description || 'No description'}
                  </span>
                </button>
              );
            })}
          </div>
          {products.length === 0 && (
            <p className="mt-2 text-[10px] text-quiet">No products yet. Add one to scope a brief.</p>
          )}
        </aside>

        <div className="min-w-0 space-y-4">
      {loading || !form ? (
        <div className="rounded-sm border border-line bg-surface p-6 text-xs text-muted">
          Loading business grounding…
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="rounded-sm border border-line bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusStyles(brief?.status ?? 'draft')}`}>
                {brief ? `${brief.status} · v${brief.version}` : 'default draft · not saved'}
              </span>
              {brief?.approved_at && (
                <span className="text-[11px] text-muted inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Approved {formatTimestamp(brief.approved_at)}
                </span>
              )}
              {brief && brief.status === 'draft' && (
                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={busy}
                  className="ml-auto min-h-[40px] inline-flex items-center gap-2 rounded-sm bg-jade px-3 text-xs font-semibold text-ink hover:bg-jade/85 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Approve this version
                </button>
              )}
            </div>
            {context && (
              <p className="text-[11px] text-muted">
                {context.persisted
                  ? context.unapproved
                    ? 'The agent uses this draft as provisional context and must not present it as approved.'
                    : 'The agent uses this approved version as business grounding.'
                  : 'No saved brief yet. The agent uses safe defaults until you save and approve one.'}
              </p>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {TEXT_FIELDS.map((field) => (
              <div key={field.key} className={field.key === 'positioning' || field.key === 'offer' ? 'lg:col-span-2' : ''}>
                <label htmlFor={`brief-${field.key}`} className="block text-xs text-muted mb-1">
                  {field.label}
                </label>
                <textarea
                  id={`brief-${field.key}`}
                  rows={field.key === 'positioning' || field.key === 'offer' ? 3 : 2}
                  value={String(form[field.key] ?? '')}
                  placeholder={field.placeholder}
                  onChange={(event) => updateField(field.key, event.target.value)}
                  className="w-full rounded-sm border border-line-strong bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
                />
              </div>
            ))}
            <div>
              <label htmlFor="brief-channels" className="block text-xs text-muted mb-1">
                Channels (comma separated)
              </label>
              <input
                id="brief-channels"
                value={channels}
                onChange={(event) => setChannels(event.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="brief-banned" className="block text-xs text-muted mb-1">
                Banned claims (comma separated)
              </label>
              <input
                id="brief-banned"
                value={bannedClaims}
                onChange={(event) => setBannedClaims(event.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="brief-kpis" className="block text-xs text-muted mb-1">
                KPI targets (comma separated)
              </label>
              <input
                id="brief-kpis"
                value={kpiTargets}
                onChange={(event) => setKpiTargets(event.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-sm bg-ivory px-4 text-xs font-semibold text-ink hover:bg-white disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Saving…' : 'Save as new draft'}
            </button>
            <span className="text-[11px] text-quiet">
              Saving creates a new version. The current approved version stays active until you
              approve the new draft.
            </span>
          </div>
        </form>
      )}

      {history.length > 0 && (
        <section className="rounded-sm border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ivory mb-2">Version history</h3>
          <ul className="space-y-2">
            {history.map((item) => (
              <li key={item.brief_id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span className="inline-flex items-center gap-2">
                  <ShieldAlert className="h-3.5 w-3.5 text-quiet" aria-hidden="true" />
                  v{item.version} · {item.status}
                </span>
                <span className="text-quiet">{formatTimestamp(item.created_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
        </div>
      </div>
    </div>
  );
}
