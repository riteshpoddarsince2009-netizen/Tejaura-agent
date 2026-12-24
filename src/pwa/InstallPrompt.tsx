import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

import { onInstallAvailability, promptInstall, watchInstallPrompt } from './install-prompt.ts';

export function InstallPrompt() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    const stopWatching = watchInstallPrompt();
    const stopListening = onInstallAvailability(setAvailable);
    return () => {
      stopWatching();
      stopListening();
    };
  }, []);

  if (!available) return null;

  return (
    <button
      type="button"
      onClick={() => void promptInstall()}
      className="fixed bottom-20 right-4 z-40 inline-flex min-h-[44px] items-center gap-2 border border-jade/40 bg-surface px-4 text-xs font-medium text-ivory shadow-lg lg:bottom-6"
    >
      <Download className="h-4 w-4 text-jade" aria-hidden="true" />
      Install TEJ
    </button>
  );
}
