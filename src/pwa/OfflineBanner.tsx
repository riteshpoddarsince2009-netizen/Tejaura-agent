import { useEffect, useState } from 'react';

import { flushOfflineOutbox, pendingOutboxCount } from './offline-client.ts';

export function OfflineBanner() {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const count = await pendingOutboxCount();
      if (active) setPending(count);
    };
    const handleOnline = () => {
      setOnline(true);
      void flushOfflineOutbox().then(refresh);
    };
    const handleOffline = () => {
      setOnline(false);
      void refresh();
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    void refresh();
    const interval = window.setInterval(() => void refresh(), 5_000);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (online && pending === 0) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 border border-amber/40 bg-[#1b1710] p-3 text-xs leading-relaxed text-amber"
    >
      <span>
        {online
          ? `${pending} change${pending === 1 ? '' : 's'} queued for replay.`
          : 'Offline. Showing cached snapshots; new changes are queued for replay.'}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void flushOfflineOutbox()
            .then(refreshPending)
            .finally(() => setBusy(false));
        }}
        className="min-h-[32px] border border-amber/40 px-3 text-[10px] font-medium text-amber hover:bg-amber/10 disabled:opacity-50"
      >
        {busy ? 'Replaying…' : 'Retry now'}
      </button>
    </div>
  );

  async function refreshPending() {
    setPending(await pendingOutboxCount());
  }
}
