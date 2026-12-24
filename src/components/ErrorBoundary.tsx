import {AlertTriangle, RotateCcw} from 'lucide-react';
import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {hasError: false, message: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('UI ErrorBoundary caught an error:', error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({hasError: false, message: ''});
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const label = this.props.scope ? `in ${this.props.scope}` : 'in the workspace';
    return (
      <div
        role="alert"
        className="min-h-[260px] w-full flex items-center justify-center p-6 bg-[var(--canvas)] text-[var(--ink)]"
      >
        <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border-strong)] rounded-xl p-6 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[var(--danger)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1">
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Something went wrong {label}
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed break-words">
                {this.state.message}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="swiss-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[var(--accent-ink)] bg-[var(--accent-btn)] hover:bg-[var(--accent-btn-hover)] rounded-md transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-2 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors"
            >
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
