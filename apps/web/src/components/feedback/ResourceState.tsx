type StateProps = {
  title: string
  description: string
}

export function LoadingState({ title = 'Loading', description = 'Fetching the latest match information.' }: Partial<StateProps>) {
  return (
    <div className="resource-state" role="status" aria-live="polite">
      <span className="loading-indicator" aria-hidden="true" />
      <div><h2>{title}</h2><p>{description}</p></div>
    </div>
  )
}

export function EmptyState({ title, description }: StateProps) {
  return (
    <div className="resource-state" role="status">
      <span className="state-marker" aria-hidden="true">—</span>
      <div><h2>{title}</h2><p>{description}</p></div>
    </div>
  )
}

export function ErrorState({ title = 'Something went wrong', description, onRetry }: Partial<StateProps> & { onRetry?: () => void }) {
  return (
    <div className="resource-state resource-state--error" role="alert">
      <span className="state-marker" aria-hidden="true">!</span>
      <div>
        <h2>{title}</h2>
        <p>{description ?? 'The request could not be completed. Try again.'}</p>
        {onRetry && <button className="text-button" type="button" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  )
}

export function OfflineState({ onRetry }: { onRetry?: () => void } = {}) {
  return (
    <div className="resource-state resource-state--offline" role="status" aria-live="polite">
      <span className="state-marker" aria-hidden="true">×</span>
      <div>
        <h2>You’re offline</h2>
        <p>Live updates are unavailable. Check your connection to reconnect.</p>
        {onRetry && <button className="text-button" type="button" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  )
}
