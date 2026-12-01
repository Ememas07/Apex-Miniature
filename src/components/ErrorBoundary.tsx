import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

const CHUNK_RELOAD_KEY = 'apex_chunk_reload_ts';

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('ChunkLoadError') ||
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed')
  );
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected interface error',
    };
  }

  componentDidCatch(error: unknown): void {
    if (isChunkLoadError(error) && typeof window !== 'undefined') {
      try {
        const lastTs = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
        if (!Number.isFinite(lastTs) || Date.now() - lastTs > 15_000) {
          window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // ignore storage restrictions
      }
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0e13]/95 p-6 text-slate-100"
      >
        <div className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#121722] p-6 shadow-2xl space-y-4 text-center">
          <div className="text-xs font-mono uppercase tracking-widest text-rose-400">
            Telemetry Link Interrupted
          </div>
          <h2 className="text-xl font-display font-extrabold text-white">
            {this.props.fallbackTitle || 'Something went wrong'}
          </h2>
          <p className="text-xs text-slate-400 break-words">{this.state.message}</p>
          <div className="flex items-center justify-center gap-3 pt-2">
            {this.props.onReset && (
              <button
                type="button"
                onClick={this.handleReset}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Return to Paddock
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-xs font-black text-black cursor-pointer"
            >
              Reload Game
            </button>
          </div>
        </div>
      </div>
    );
  }
}
