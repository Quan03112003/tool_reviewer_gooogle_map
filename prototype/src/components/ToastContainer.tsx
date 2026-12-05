import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  createdAt: string;
  durationMs: number;
}

type Listener = (toast: ToastItem) => void;
const listeners = new Set<Listener>();

function emitToast(type: ToastType, title: string, message?: string, durationMs?: number) {
  const item: ToastItem = {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    title,
    message,
    createdAt: new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date()),
    durationMs: durationMs ?? (type === 'error' ? 8000 : type === 'warning' ? 6500 : 4800),
  };
  for (const fn of listeners) fn(item);
}

export const notify = {
  success: (title: string, message?: string, durationMs?: number) =>
    emitToast('success', title, message, durationMs),
  error: (title: string, message?: string, durationMs?: number) =>
    emitToast('error', title, message, durationMs),
  warning: (title: string, message?: string, durationMs?: number) =>
    emitToast('warning', title, message, durationMs),
  info: (title: string, message?: string, durationMs?: number) =>
    emitToast('info', title, message, durationMs),
};

const STYLES: Record<
  ToastType,
  {
    wrapper: string;
    icon: React.ReactNode;
    titleCls: string;
    badge: string;
  }
> = {
  success: {
    wrapper: 'bg-white border-emerald-200 border-l-4 border-l-emerald-600 shadow-lg',
    icon: <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />,
    titleCls: 'text-emerald-900',
    badge: 'bg-emerald-100 text-emerald-800',
  },
  error: {
    wrapper: 'bg-white border-red-200 border-l-4 border-l-red-600 shadow-lg',
    icon: <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />,
    titleCls: 'text-red-900',
    badge: 'bg-red-100 text-red-800',
  },
  warning: {
    wrapper: 'bg-white border-amber-200 border-l-4 border-l-amber-500 shadow-lg',
    icon: <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />,
    titleCls: 'text-amber-950',
    badge: 'bg-amber-100 text-amber-900',
  },
  info: {
    wrapper: 'bg-white border-blue-200 border-l-4 border-l-blue-600 shadow-lg',
    icon: <Info className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />,
    titleCls: 'text-blue-950',
    badge: 'bg-blue-100 text-blue-800',
  },
};

const TYPE_LABEL: Record<ToastType, string> = {
  success: 'THÀNH CÔNG',
  error: 'THẤT BẠI',
  warning: 'CẢNH BÁO',
  info: 'THÔNG BÁO',
};

const ToastCard: React.FC<{ item: ToastItem; onDismiss: (id: string) => void }> = ({
  item,
  onDismiss,
}) => {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => onDismiss(item.id), item.durationMs);
    return () => window.clearTimeout(timer);
  }, [item.id, item.durationMs, paused, onDismiss]);

  const st = STYLES[item.type];

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`pointer-events-auto rounded-xl border p-3.5 transition-all duration-200 ${st.wrapper}`}
    >
      <div className="flex items-start gap-2.5">
        {st.icon}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide ${st.badge}`}>
                {TYPE_LABEL[item.type]}
              </span>
              <span className="text-[10px] text-slate-400 font-mono">{item.createdAt}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="Đóng thông báo"
              className="text-slate-400 hover:text-slate-700 p-0.5 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className={`text-xs font-bold mt-1 leading-snug ${st.titleCls}`}>{item.title}</div>
          {item.message && (
            <div className="text-xs text-slate-600 mt-0.5 leading-relaxed break-words">
              {item.message}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const ToastContainer: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const handler: Listener = (toast) => {
      setToasts((prev) => [toast, ...prev].slice(0, 5));
    };
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  const dismiss = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-4 right-4 z-[9999] flex flex-col gap-2.5 max-w-md w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={dismiss} />
      ))}
    </div>
  );
};
