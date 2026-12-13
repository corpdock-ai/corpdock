export interface SearchableSessionEvent {
  type: string
  content?: string
  metadata?: Record<string, any>
}

export interface SessionTurnFilterResult<T extends SearchableSessionEvent> {
  filtered: T[]
  matchedTurns: number
  totalTurns: number
}

/**
 * Group linear session events into coherent conversation turns (each starting at a 'user' event)
 * and filter turns matching all whitespace-separated query tokens across content & tool names.
 */
export function filterSessionEventsByQuery<T extends SearchableSessionEvent>(
  events: T[],
  query: string,
): SessionTurnFilterResult<T> {
  if (!Array.isArray(events) || events.length === 0) {
    return { filtered: [], matchedTurns: 0, totalTurns: 0 }
  }

  const turns: T[][] = []
  let current: T[] = []
  for (const ev of events) {
    if (ev.type === 'user' && current.length > 0) {
      turns.push(current)
      current = [ev]
    } else {
      current.push(ev)
    }
  }
  if (current.length > 0) {
    turns.push(current)
  }

  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  if (tokens.length === 0) {
    return { filtered: events, matchedTurns: turns.length, totalTurns: turns.length }
  }

  const matched: T[][] = []
  for (const turn of turns) {
    const haystack = turn
      .map((ev) => {
        const meta = ev.metadata || {}
        return [ev.content || '', meta.tool || '', meta.title || '', meta.filename || ''].join(' ')
      })
      .join('\n')
      .toLowerCase()

    if (tokens.every((tok) => haystack.includes(tok))) {
      matched.push(turn)
    }
  }

  return {
    filtered: matched.flat(),
    matchedTurns: matched.length,
    totalTurns: turns.length,
  }
}
