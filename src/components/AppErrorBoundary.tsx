import React from 'react';
import { OctagonAlert, RefreshCw } from 'lucide-react';
import { resetPwaCachesAndReload } from '../pwa/PWAContext';

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const msg =
      error instanceof Error && error.message
        ? error.message
        : 'Unexpected interface rendering error.';
    return {
      hasError: true,
      errorMessage: msg,
    };
  }

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070B12] p-6 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#0E1522] p-6 shadow-2xl">
          <div className="flex items-center gap-2.5 text-rose-400">
            <OctagonAlert className="h-5 w-5 shrink-0" />
            <h1 className="font-display text-base font-semibold text-slate-50">
              Cần làm mới phiên bản ứng dụng PWA
            </h1>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            Phiên bản giao diện cũ vừa được phát hiện sau khi hệ thống cập nhật. Nhấn nút bên dưới để xóa bộ nhớ đệm cũ và đồng bộ phiên bản mới nhất.
          </p>
          {this.state.errorMessage && (
            <p className="mt-2 rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2 font-mono text-[11px] text-slate-400 break-words">
              {this.state.errorMessage}
            </p>
          )}
          <button
            type="button"
            onClick={() => void resetPwaCachesAndReload()}
            className="mt-4 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Làm mới Cache & Tải lại App</span>
          </button>
        </div>
      </div>
    );
  }
}
