import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { friendlyErrorMessage } from '../lib/errors.ts';

interface ErrorBoundaryProps {
  children: ReactNode;
  workspaceName?: string;
  onResetHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[RiftOps ErrorBoundary]', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { message } = friendlyErrorMessage(
      this.state.error,
      'This workspace encountered an unexpected error.',
    );

    return (
      <section className="ro-error-boundary" role="alert" aria-live="assertive">
        <div className="ro-state-panel ro-state-panel--error">
          <div className="ro-state-panel__icon">
            <AlertTriangle aria-hidden="true" />
          </div>
          <div className="ro-state-panel__copy">
            <strong>
              {this.props.workspaceName ? `${this.props.workspaceName} unavailable` : 'Workspace unavailable'}
            </strong>
            <p>{message}</p>
          </div>
          <div className="ro-state-panel__actions">
            <button type="button" className="ro-btn-primary" onClick={this.handleRetry}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry Workspace</span>
            </button>
            {this.props.onResetHome && (
              <button type="button" className="ro-btn-ghost" onClick={() => {
                this.setState({ hasError: false, error: null });
                this.props.onResetHome?.();
              }}>
                <Home className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Return Home</span>
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }
}

export default ErrorBoundary;
