export interface NotificationTracker {
  user: string
  seen: Set<string>
  unread: Set<string>
  feedReady: boolean
  jobsReady: boolean
}

// A source's first successful snapshot is its baseline, even if the other source arrived earlier.
export function trackNotifications<T extends { id: string; kind: string; level: string }>(
  state: NotificationTracker, events: T[], feedOK: boolean, jobsOK: boolean,
) {
  const fresh: T[] = []
  const visible = new Set<string>()
  for (const event of events) {
    const id = event.id + ':' + event.level
    visible.add(id)
    if (!state.seen.has(id) && (event.kind === 'job' ? state.jobsReady : state.feedReady)) {
      fresh.push(event)
      state.unread.add(id)
    }
    state.seen.add(id)
  }
  state.feedReady ||= feedOK
  state.jobsReady ||= jobsOK
  if (feedOK && jobsOK) {
    for (const id of state.unread) if (!visible.has(id)) state.unread.delete(id)
  }
  state.seen = new Set([...state.seen].slice(-500))
  return { fresh, visible }
}
