// A late response may still resolve after the browser has been asked to abort.
export class SessionHistory {
  private current?: AbortController

  cancel() {
    this.current?.abort()
    this.current = undefined
  }

  async load<T>(read: (signal: AbortSignal) => Promise<T[]>, apply: (events: T[]) => void) {
    this.cancel()
    const request = new AbortController()
    this.current = request
    let events: T[]
    try {
      events = await read(request.signal)
    } catch {
      events = []
    }
    if (this.current !== request) return
    this.current = undefined
    apply(events)
  }
}

export class ReplyBuffer {
  private text = ''

  append(delta: string) {
    this.text += delta
    return this.text
  }

  drain() {
    const text = this.text
    this.text = ''
    return text
  }
}
