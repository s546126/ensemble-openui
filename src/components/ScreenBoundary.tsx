import { Component, type ReactNode } from "react";

interface ScreenBoundaryProps {
  resetKey: string;
  onRetry: () => void;
  children: ReactNode;
}

interface ScreenBoundaryState {
  error: string | null;
}

export class ScreenBoundary extends Component<ScreenBoundaryProps, ScreenBoundaryState> {
  state: ScreenBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ScreenBoundaryState {
    const message = error instanceof Error ? error.message : "This scenario failed to render.";
    return { error: message };
  }

  componentDidUpdate(prev: ScreenBoundaryProps) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fb-empty fb-empty-error" data-testid="screen-error" role="alert">
        <p className="fb-empty-title">This scenario could not be drawn.</p>
        <p className="fb-subtle">{this.state.error}</p>
        <button
          type="button"
          className="fb-btn fb-btn-primary"
          data-testid="btn-screen-retry"
          onClick={() => {
            this.setState({ error: null });
            this.props.onRetry();
          }}
        >
          Retry scenario
        </button>
      </div>
    );
  }
}
