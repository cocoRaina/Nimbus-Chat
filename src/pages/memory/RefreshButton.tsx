export function RefreshButton({ onRefresh, loading }: { onRefresh: () => void; loading: boolean }) {
  return <button type="button" className="btn-refresh" onClick={onRefresh} disabled={loading}
    aria-label={loading ? '正在刷新' : '刷新'} title="刷新">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 4v6h-6M20 10a8 8 0 1 0 .2 4" />
    </svg>
  </button>
}
