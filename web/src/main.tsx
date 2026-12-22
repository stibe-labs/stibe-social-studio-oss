import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { App } from "./App";

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <main className="min-h-dvh flex items-center justify-center p-6 bg-[#090B10] text-zinc-100">
          <div className="max-w-md w-full rounded-2xl border border-red-500/40 bg-[#121620] p-6">
            <h1 className="text-lg font-bold text-red-400">Something went wrong</h1>
            <p className="mt-2 text-sm text-zinc-300">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 min-h-[44px] px-4 rounded-xl bg-amber-500 text-zinc-950 font-semibold"
            >
              Reload Studio
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
