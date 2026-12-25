import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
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

    return (
      <div role="alert" className="min-h-[260px] flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <h2 className="text-2xl font-semibold tracking-[-0.018em]">Something went wrong here</h2>
          <p className="text-[15px] text-sub break-words">{this.state.message}</p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button type="button" onClick={this.handleReset} className="btn btn-primary">
              Try again
            </button>
            <button type="button" onClick={() => window.location.reload()} className="btn btn-secondary">
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
