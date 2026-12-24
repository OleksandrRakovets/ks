import { type BrowserReturnHint, watchBrowserReturn } from '@/features/freshness/browser-return'

export type LiveListSchedulerOptions = {
  readonly readScores: (signal: AbortSignal) => Promise<void>
  readonly readFullList: () => Promise<void>
  readonly hasScores: () => boolean
  /**
   * When a periodic full read falls due, resolving true skips it because the page is already current.
   * A demanded or return read is never skipped.
   */
  readonly isCurrent?: (signal: AbortSignal) => Promise<boolean>
  readonly onHide?: () => void
  /** Runs before a return read; demands made until it settles are covered by that read. */
  readonly beforeResumeRead?: (hint: BrowserReturnHint) => Promise<void>
}

const SCORE_INTERVAL_MS = 30_000

const MEMBERSHIP_INTERVAL_MS = 60_000

const SCORE_TIMEOUT_MS = 10_000

/**
 * Coordinates the two live-list reads and browser lifecycle signals.
 *
 * The controller deliberately owns one timer: a full loader read dominates a
 * score read whenever both deadlines are due because the loader supplies both
 * membership and authoritative scores. The membership deadline also removes
 * recent results once they leave the server's live window, at most one interval
 * late. Deadlines are absolute local instants, so a throttled or suspended tab
 * catches up rather than accumulating interval drift.
 */
export class LiveListController {
  readonly #options: LiveListSchedulerOptions
  #timer?: number
  #stopWatchingBrowser?: () => void
  #scoreAbort?: AbortController
  #cancelScore?: () => void
  #checkAbort?: AbortController
  #fullGeneration?: number
  #generation = 0
  #disposed = false
  #pageHidden = false
  #catchingUp = false
  #pendingFull = false
  #scoreDueAt: number
  #membershipDueAt: number

  constructor(options: LiveListSchedulerOptions) {
    this.#options = options
    const now = Date.now()
    this.#scoreDueAt = now + SCORE_INTERVAL_MS
    this.#membershipDueAt = now + MEMBERSHIP_INTERVAL_MS
  }

  /** Starts deadlines and installs all document/window lifecycle listeners. */
  start(): void {
    this.#stopWatchingBrowser = watchBrowserReturn({
      onHide: () => this.#hide(),
      onReturn: (hint) => this.#resume(hint),
    })
    this.#schedule()
  }

  /**
   * Records a committed list projection and rereads score availability without restarting
   * periodic deadlines. Call when pollable rows change.
   */
  snapshot(): void {
    this.#schedule()
  }

  /**
   * Requests authoritative membership now. Repeated demands coalesce while the
   * same full read is underway, and that read cancels any explicit score fetch.
   */
  demandFullRead(): void {
    this.#pendingFull = true
    this.#schedule()
  }

  /** Starts the score interval afresh, for a page that stops receiving scores some other way. */
  restartScoreDeadline(): void {
    this.#scoreDueAt = Date.now() + SCORE_INTERVAL_MS
    this.#schedule()
  }

  /** Synchronously stops timers, aborts explicit score I/O, and removes listeners. */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#generation++
    this.#stopWork()
    this.#stopWatchingBrowser?.()
  }

  #hide() {
    this.#pageHidden = true
    this.#generation++
    this.#fullGeneration = undefined
    this.#catchingUp = false
    this.#stopWork()
    this.#options.onHide?.()
  }

  #resume(hint: BrowserReturnHint) {
    if (this.#disposed) return
    this.#pageHidden = false

    if (this.#catchingUp) return
    this.#catchingUp = true
    this.#generation++
    this.#fullGeneration = undefined
    // A pre-hide Router revalidation may still settle, but its generation was
    // invalidated. The replacement read is the only one allowed to schedule work.
    const { beforeResumeRead } = this.#options
    void this.#readFull(beforeResumeRead && (() => beforeResumeRead(hint)))
  }

  #schedule() {
    this.#clearTimer()

    if (!this.#isForeground() || this.#fullGeneration !== undefined) return
    const now = Date.now()

    if (this.#pendingFull || this.#membershipDueAt <= now) {
      void this.#readFull(undefined, !this.#pendingFull)

      return
    }

    const canPollScores = this.#options.hasScores() && this.#scoreAbort === undefined

    if (canPollScores && this.#scoreDueAt <= now) {
      void this.#readScores()

      return
    }

    // While a score GET is pending the membership wake-up remains armed, so it can preempt slow
    // scores rather than waiting for their network completion or timeout.
    const next = Math.min(this.#membershipDueAt, canPollScores ? this.#scoreDueAt : Infinity)

    this.#timer = window.setTimeout(() => this.#schedule(), Math.max(0, next - now))
  }

  async #readFull(prepare?: () => Promise<void>, periodic = false) {
    if (!this.#isForeground() || this.#fullGeneration !== undefined) return
    this.#abortScores()
    const generation = this.#generation
    this.#fullGeneration = generation
    let succeeded = false

    try {
      if (prepare) {
        await prepare()

        if (this.#disposed || generation !== this.#generation) return
      }

      this.#pendingFull = false

      if (periodic) {
        const current = await this.#isStillCurrent()

        // Hidden or disposed during the check: the router now belongs to someone else.
        if (this.#disposed || generation !== this.#generation) return

        if (!current) await this.#options.readFullList()
      } else await this.#options.readFullList()

      succeeded = true
    } catch {
      // Router loader errors may replace the page with its error boundary. If still mounted,
      // retry on the membership cadence.
    }

    if (this.#disposed || generation !== this.#generation || this.#fullGeneration !== generation) return
    this.#fullGeneration = undefined
    this.#catchingUp = false
    const now = Date.now()
    this.#membershipDueAt = now + MEMBERSHIP_INTERVAL_MS

    if (succeeded) this.#scoreDueAt = now + SCORE_INTERVAL_MS
    this.#schedule()
  }

  /** A check that fails falls back to the full read, which owns error handling. */
  async #isStillCurrent() {
    const controller = new AbortController()
    this.#checkAbort = controller
    const timeout = window.setTimeout(() => controller.abort(), SCORE_TIMEOUT_MS)

    try {
      return (await this.#options.isCurrent?.(controller.signal)) === true
    } catch {
      return false
    } finally {
      window.clearTimeout(timeout)
    }
  }

  async #readScores() {
    if (!this.#isForeground() || this.#scoreAbort !== undefined || !this.#options.hasScores()) return
    const generation = this.#generation
    const controller = new AbortController()
    this.#scoreAbort = controller
    this.#schedule()
    // Cancelling the explicit fetch also settles our wait even if an adapter ignores AbortSignal.
    // Each request owns its timeout; an old finally block cannot clear a newer request's timer.
    let timeout: number | undefined

    try {
      await Promise.race([
        new Promise<never>((_, reject) => {
          this.#cancelScore = () => {
            if (timeout !== undefined) window.clearTimeout(timeout)
            timeout = undefined
            reject(new Error('Match score read cancelled'))
          }

          timeout = window.setTimeout(() => {
            controller.abort()
            reject(new Error('Match score read timed out'))
          }, SCORE_TIMEOUT_MS)
        }),
        this.#options.readScores(controller.signal),
      ])
    } catch {
      // Preserve monotonic UI state and retry on the next score deadline.
    }

    if (timeout !== undefined) window.clearTimeout(timeout)

    if (this.#scoreAbort !== controller) return
    this.#scoreAbort = undefined
    this.#cancelScore = undefined

    if (this.#disposed || generation !== this.#generation) return
    this.#scoreDueAt = Date.now() + SCORE_INTERVAL_MS
    this.#schedule()
  }

  #stopWork() {
    this.#clearTimer()
    this.#abortScores()
    this.#checkAbort?.abort()
  }

  #abortScores() {
    this.#scoreAbort?.abort()
    this.#scoreAbort = undefined
    this.#cancelScore?.()
    this.#cancelScore = undefined
  }

  #clearTimer() {
    if (this.#timer !== undefined) window.clearTimeout(this.#timer)
    this.#timer = undefined
  }

  #isForeground() {
    return !this.#disposed && !this.#pageHidden && document.visibilityState === 'visible'
  }
}
