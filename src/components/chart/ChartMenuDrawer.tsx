import { useEffect } from 'react';
import {
  Activity,
  Database,
  FileText,
  Home,
  PlugZap,
  Settings,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { AlgoQuantLogo } from '../AlgoQuantLogo.tsx';

export type DrawerDestination =
  | 'landing'
  | 'connection'
  | 'paper'
  | 'reports'
  | 'quality'
  | 'instruments'
  | 'logs'
  | 'settings';

interface ChartMenuDrawerProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (dest: DrawerDestination) => void;
}

const MENU_ITEMS: { id: DrawerDestination; label: string; icon: typeof PlugZap }[] = [
  { id: 'connection', label: 'Connection Test', icon: PlugZap },
  { id: 'paper', label: 'Paper Trading', icon: Wallet },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'quality', label: 'Data Quality', icon: ShieldCheck },
  { id: 'instruments', label: 'Instruments', icon: Database },
  { id: 'logs', label: 'Logs & Health', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function ChartMenuDrawer({ open, onClose, onNavigate }: ChartMenuDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over panel */}
      <aside
        role="dialog"
        aria-label="Navigation menu"
        className="relative z-10 flex h-full w-64 flex-col border-r shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="flex h-12 items-center justify-between border-b px-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <AlgoQuantLogo
            size="sm"
            onClick={() => {
              onClose();
              onNavigate('landing');
            }}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {MENU_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(item.id);
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="my-2 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

          <button
            type="button"
            onClick={() => {
              onClose();
              onNavigate('landing');
            }}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <Home className="h-4 w-4 shrink-0" />
            <span>Home</span>
          </button>
        </nav>

        <div
          className="border-t px-4 py-3 text-[11px] text-[var(--text-muted)]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          AlgoQuant · Local SQLite Desk
        </div>
      </aside>
    </div>
  );
}
