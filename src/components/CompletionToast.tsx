import {AlertCircle, Bell, CheckCircle2, X} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import type {BrowserNotificationPermission} from '../services/notifications';
import type {CompletionNotificationPayload} from '../utils/notifications';

export interface CompletionToastItem extends CompletionNotificationPayload {
  id: number;
  ok: boolean;
}

interface CompletionToastProps {
  toast: CompletionToastItem | null;
  permission: BrowserNotificationPermission;
  onEnableDesktopAlerts: () => void;
  onDismiss: () => void;
}

export const CompletionToast: React.FC<CompletionToastProps> = ({
  toast,
  permission,
  onEnableDesktopAlerts,
  onDismiss,
}) => {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!toast || hovered) return;
    const timer = window.setTimeout(onDismiss, 10000);
    return () => window.clearTimeout(timer);
  }, [toast, hovered, onDismiss]);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="swiss-reveal fixed bottom-4 right-4 z-40 w-[min(370px,calc(100vw-2rem))] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] shadow-lg px-3.5 py-3 flex items-start gap-2.5"
    >
      {toast.ok ? (
        <CheckCircle2
          className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5"
          strokeWidth={1.8}
          aria-hidden="true"
        />
      ) : (
        <AlertCircle
          className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5"
          strokeWidth={1.8}
          aria-hidden="true"
        />
      )}

      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-semibold text-[var(--ink)] leading-snug">{toast.title}</p>
        <p className="text-[11px] font-mono-nums text-[var(--ink-secondary)] leading-relaxed break-words">
          {toast.body}
        </p>
        {permission === 'default' && (
          <button
            type="button"
            onClick={onEnableDesktopAlerts}
            className="inline-flex items-center gap-1 pt-0.5 text-[11px] font-medium text-[var(--accent)] hover:text-[var(--accent-hover)] underline underline-offset-2 cursor-pointer"
          >
            <Bell className="w-3 h-3" strokeWidth={1.7} aria-hidden="true" />
            Enable desktop alerts
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] rounded shrink-0 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
      </button>
    </div>
  );
};
