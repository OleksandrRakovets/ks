/** What the camera needs to know about the sheet; the world's transform origin is its top-left corner. */
export type CameraPlacement = Readonly<{
  width: number
  height: number
  /** Height covered at the top of the viewport, such as the round rail. */
  inset: number
  /** The farthest zoom, where pair names are still drawn. */
  floor: number
  /** World point to centre on the first paint. */
  x: number
  y: number
}>

export type CameraView = Readonly<{ scale: number; x: number; y: number }>

const MAX_SCALE = 1.6

const DRAG_SLOP = 8

const DOUBLE_TAP_MS = 320

/** The inline script that runs `placeCamera` on the element just before it, before the first paint. */
export function placementScript(placement: CameraPlacement): string {
  return `(${placeCamera.toString()})(document.currentScript.previousElementSibling,${JSON.stringify(placement)},${MAX_SCALE})`
}

/**
 * Owns the sheet's own pan and zoom, so a pinch never zooms the page. Only the person moves it: data
 * updates re-render the cards inside the world and never call it. Pointer events with
 * `touch-action: none` drive it; a tap that does not move stays a native click on the card's links,
 * unless it stops the sheet moving. Pointers are captured only once a gesture starts, because capture
 * retargets the click to the host. While moving, the world is one GPU layer; once still, the browser
 * rasterizes sharp text again.
 */
export class BracketCamera {
  readonly #host: HTMLElement
  readonly #world: HTMLElement
  readonly #placement: CameraPlacement
  readonly #onChange: (view: CameraView) => void
  readonly #onSettle: (view: CameraView) => void
  readonly #pointers = new Map<number, { x: number; y: number; x0: number; y0: number }>()
  readonly #abort = new AbortController()
  readonly #resize: ResizeObserver
  #view: CameraView
  #samples: Array<{ x: number; y: number; t: number }> = []
  #pinch: { distance: number; scale: number; wx: number; wy: number } | null = null
  #dragged = false
  #suppressClick = false
  /** The current press stopped a fling, flight or bounce, so it is not a tap. */
  #interrupted = false
  /** A desktop Safari trackpad pinch, anchored at a world point. */
  #trackpad: { scale: number; wx: number; wy: number } | null = null
  #lastTap: { t: number; x: number; y: number } | null = null
  #frame = 0
  #settleTimer = 0

  constructor(
    host: HTMLElement,
    world: HTMLElement,
    placement: CameraPlacement,
    onChange: (view: CameraView) => void,
    onSettle: (view: CameraView) => void,
  ) {
    this.#host = host
    this.#world = world
    this.#placement = placement
    this.#onChange = onChange
    this.#onSettle = onSettle
    this.#view = placeCamera(host, placement, MAX_SCALE)

    const signal = this.#abort.signal
    host.addEventListener('pointerdown', (e) => this.#down(e), { signal })
    host.addEventListener('pointermove', (e) => this.#move(e), { signal })
    host.addEventListener('pointerup', (e) => this.#up(e), { signal })
    host.addEventListener('pointercancel', (e) => this.#cancel(e), { signal })
    // Only the host's own capture counts; moving a touch's implicit capture off a card also fires this.
    host.addEventListener(
      'lostpointercapture',
      (e) => {
        if (e.target === host) this.#cancel(e)
      },
      { signal },
    )
    host.addEventListener('dragstart', (e) => e.preventDefault(), { signal })
    host.addEventListener('wheel', (e) => this.#wheel(e), { passive: false, signal })

    // Safari's own pinch events: touch-action alone has not always kept iOS from zooming the page, and
    // they are desktop Safari's only trackpad pinch.
    for (const type of ['gesturestart', 'gesturechange', 'gestureend'])
      host.addEventListener(type, (e) => this.#safariGesture(e), { signal })
    host.addEventListener(
      'click',
      (e) => {
        // A drag that started on a link must not end as a click on it. Keyboard clicks have detail 0.
        if (this.#suppressClick && e.detail !== 0) {
          e.preventDefault()
          e.stopPropagation()
          this.#suppressClick = false

          return
        }

        // The click may navigate before the debounced save, so this history entry keeps the view now.
        this.#flush()
      },
      { capture: true, signal },
    )
    // Focus and fragment navigation scroll even a clipped container; the transform is the only offset.
    host.addEventListener(
      'scroll',
      () => {
        host.scrollTop = 0
        host.scrollLeft = 0
      },
      { signal },
    )
    this.#resize = new ResizeObserver(() => this.#apply())
    this.#resize.observe(host)
    this.#apply()
  }

  get view(): CameraView {
    return this.#view
  }

  /** The world point at the centre of the visible area. */
  get centre() {
    const { scale, x, y } = this.#view
    const inset = this.#placement.inset

    return { x: (this.#vw / 2 - x) / scale, y: (inset + (this.#vh - inset) / 2 - y) / scale }
  }

  get #vw() {
    return this.#host.clientWidth
  }

  get #vh() {
    return this.#host.clientHeight
  }

  /** The farthest zoom: the whole sheet when it fits at the floor, else the floor. */
  get #min() {
    const { width, height, inset, floor } = this.#placement

    return Math.min(1, Math.max(floor, Math.min(this.#vw / width, (this.#vh - inset) / height)))
  }

  /** The zoom at which the first-round column fits the visible height. */
  get #fit() {
    const { height, inset } = this.#placement

    return Math.min(1, Math.max(this.#min, (this.#vh - inset) / height))
  }

  /** Whether a world rectangle is fully on screen below the inset. */
  shows(x: number, y: number, width: number, height: number): boolean {
    const { scale, x: tx, y: ty } = this.#view
    const left = tx + x * scale
    const top = ty + y * scale

    return (
      left >= 0 &&
      top >= this.#placement.inset &&
      left + width * scale <= this.#vw &&
      top + height * scale <= this.#vh
    )
  }

  /** Eases to a world point, keeping the current zoom unless it is farther than reading size. */
  flyTo(x: number, y: number, scale = Math.max(this.#view.scale, this.#fit), ms = 320): void {
    this.#stop()
    this.#moving()
    const from = this.#view
    const target = this.#clamp(this.#centred(x, y, this.#limit(scale)))
    const start = performance.now()

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#set(target)
      this.#settle()

      return
    }

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms)
      const k = 1 - (1 - t) ** 3
      // Log-space zoom feels even in both directions.
      const s = from.scale * (target.scale / from.scale) ** k
      const f = from.scale === target.scale ? k : (s - from.scale) / (target.scale - from.scale)
      this.#set({ scale: s, x: from.x + (target.x - from.x) * f, y: from.y + (target.y - from.y) * f })

      if (t < 1) {
        this.#frame = requestAnimationFrame(step)

        return
      }

      this.#frame = 0
      this.#settle()
    }

    this.#frame = requestAnimationFrame(step)
  }

  dispose(): void {
    this.#stop()
    window.clearTimeout(this.#settleTimer)
    this.#abort.abort()
    this.#resize.disconnect()
  }

  #limit(scale: number) {
    return Math.min(MAX_SCALE, Math.max(this.#min, scale))
  }

  #centred(x: number, y: number, scale: number): CameraView {
    const inset = this.#placement.inset

    return { scale, x: this.#vw / 2 - x * scale, y: inset + (this.#vh - inset) / 2 - y * scale }
  }

  #clamp(view: CameraView): CameraView {
    const { width, height, inset } = this.#placement
    const margin = 24
    const w = width * view.scale
    const h = height * view.scale
    const vh = this.#vh - inset

    return {
      scale: view.scale,
      x: w <= this.#vw ? (this.#vw - w) / 2 : Math.min(margin, Math.max(this.#vw - w - margin, view.x)),
      y: h <= vh ? inset : Math.min(inset + margin, Math.max(this.#vh - h - margin, view.y)),
    }
  }

  #set(view: CameraView) {
    this.#view = view
    this.#world.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`
    this.#onChange(view)
  }

  #apply() {
    this.#set(this.#clamp({ ...this.#view, scale: this.#limit(this.#view.scale) }))
  }

  #moving() {
    window.clearTimeout(this.#settleTimer)
    this.#world.style.willChange = 'transform'
  }

  #settle() {
    window.clearTimeout(this.#settleTimer)
    this.#settleTimer = window.setTimeout(() => this.#flush(), 120)
  }

  /** Runs a pending settle now. */
  #flush() {
    if (!this.#settleTimer) return
    window.clearTimeout(this.#settleTimer)
    this.#settleTimer = 0
    this.#world.style.willChange = ''
    this.#onSettle(this.#view)
  }

  #stop() {
    cancelAnimationFrame(this.#frame)
    this.#frame = 0
  }

  #toWorld(clientX: number, clientY: number) {
    const rect = this.#host.getBoundingClientRect()
    const { scale, x, y } = this.#view

    return { wx: (clientX - rect.left - x) / scale, wy: (clientY - rect.top - y) / scale }
  }

  #down(e: PointerEvent) {
    // A third finger neither pans nor changes the pinch.
    if ((e.pointerType === 'mouse' && e.button !== 0) || this.#pointers.size >= 2) return

    if (!this.#pointers.size) {
      // A press that stops the sheet only stops it: no tap, no double tap, and no click on a link.
      this.#interrupted = this.#frame !== 0
      this.#suppressClick = this.#interrupted

      if (this.#interrupted) this.#lastTap = null
    }

    this.#stop()
    this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY })
    this.#samples = [{ x: e.clientX, y: e.clientY, t: performance.now() }]
    this.#dragged = false

    if (this.#pointers.size === 2) {
      const [a, b] = this.#pair()

      for (const id of this.#pointers.keys()) this.#capture(id)
      this.#pinch = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        scale: this.#view.scale,
        ...this.#toWorld((a.x + b.x) / 2, (a.y + b.y) / 2),
      }
      this.#dragged = true
      this.#suppressClick = true
      this.#moving()
    }
  }

  #pair() {
    const [a, b] = [...this.#pointers.values()]

    return [a, b] as const
  }

  #capture(id: number) {
    try {
      this.#host.setPointerCapture(id)
    } catch {
      // The pointer already ended.
    }
  }

  #move(e: PointerEvent) {
    const p = this.#pointers.get(e.pointerId)

    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    p.x = e.clientX
    p.y = e.clientY

    if (this.#pinch && this.#pointers.size >= 2) {
      const [a, b] = this.#pair()
      const rect = this.#host.getBoundingClientRect()

      // A pinch may overshoot the limits a little and eases back on release.
      const scale = Math.min(
        MAX_SCALE,
        Math.max(
          this.#min * 0.85,
          (this.#pinch.scale * Math.hypot(a.x - b.x, a.y - b.y)) / this.#pinch.distance,
        ),
      )

      this.#set({
        scale,
        x: (a.x + b.x) / 2 - rect.left - this.#pinch.wx * scale,
        y: (a.y + b.y) / 2 - rect.top - this.#pinch.wy * scale,
      })

      return
    }

    if (!this.#dragged) {
      if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < DRAG_SLOP) return
      this.#dragged = true
      this.#suppressClick = true
      this.#capture(e.pointerId)
      this.#moving()
    }

    this.#set(this.#clamp({ ...this.#view, x: this.#view.x + dx, y: this.#view.y + dy }))
    const now = performance.now()
    this.#samples.push({ x: e.clientX, y: e.clientY, t: now })

    while (this.#samples.length > 2 && now - this.#samples[0].t > 80) this.#samples.shift()
  }

  #up(e: PointerEvent) {
    const p = this.#pointers.get(e.pointerId)

    if (!p) return
    this.#pointers.delete(e.pointerId)

    if (this.#pinch) {
      this.#dropPinch()

      return
    }

    if (this.#pointers.size) return

    if (this.#dragged) this.#fling()
    else if (this.#interrupted) this.#bounce()
    else this.#tap(e)
  }

  /** A cancelled or lost pointer ends its gesture where it is; it is never a tap or a fling. */
  #cancel(e: PointerEvent) {
    if (!this.#pointers.delete(e.pointerId)) return

    if (this.#pinch) this.#dropPinch()
    else if (!this.#pointers.size) this.#bounce()
  }

  /** A pinch that loses a finger continues as a pan with the other, which can fling on release. */
  #dropPinch() {
    this.#pinch = null
    const rest = this.#pointers.values().next()

    if (rest.done === true) {
      this.#bounce()

      return
    }

    rest.value.x0 = rest.value.x
    rest.value.y0 = rest.value.y
    this.#samples = [{ x: rest.value.x, y: rest.value.y, t: performance.now() }]
  }

  #fling() {
    const first = this.#samples[0]
    const last = this.#samples.at(-1)!
    const dt = Math.max(1, last.t - first.t)
    const stale = performance.now() - last.t > 60
    let vx = stale ? 0 : (last.x - first.x) / dt
    let vy = stale ? 0 : (last.y - first.y) / dt

    // A pinch may have left the scale past its limits, so every pan ends through the bounce.
    if (Math.hypot(vx, vy) <= 0.1) {
      this.#bounce()

      return
    }

    let previous = performance.now()

    const step = (now: number) => {
      const k = Math.min(48, now - previous)
      previous = now
      this.#set(this.#clamp({ ...this.#view, x: this.#view.x + vx * k, y: this.#view.y + vy * k }))
      const decay = 0.994 ** k
      vx *= decay
      vy *= decay

      if (Math.hypot(vx, vy) > 0.02) {
        this.#frame = requestAnimationFrame(step)

        return
      }

      this.#frame = 0
      this.#bounce()
    }

    this.#frame = requestAnimationFrame(step)
  }

  /** A double tap on empty sheet switches between the opening fit and reading zoom at that point. */
  #tap(e: PointerEvent) {
    if (e.target instanceof Element && e.target.closest('a, button')) return
    const now = performance.now()
    const last = this.#lastTap
    this.#lastTap = { t: now, x: e.clientX, y: e.clientY }

    if (!last || now - last.t > DOUBLE_TAP_MS || Math.hypot(last.x - e.clientX, last.y - e.clientY) > 30)
      return
    this.#lastTap = null
    const { wx, wy } = this.#toWorld(e.clientX, e.clientY)

    const reading = this.#limit(Math.max(1, this.#fit * 1.6))

    this.flyTo(wx, wy, this.#view.scale < reading * 0.95 ? reading : this.#fit)
  }

  #wheel(e: WheelEvent) {
    e.preventDefault()
    this.#stop()
    this.#moving()
    const { scale, x, y } = this.#view

    // Line and page wheels report in their own units.
    const unit =
      e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.#vh : 1

    const dx = e.deltaX * unit
    const dy = e.deltaY * unit

    if (e.ctrlKey || e.metaKey) {
      // Trackpad pinch arrives as a ctrl-wheel, except in Safari.
      const { wx, wy } = this.#toWorld(e.clientX, e.clientY)
      const rect = this.#host.getBoundingClientRect()
      const next = this.#limit(scale * Math.exp(-dy * 0.01))
      this.#set(
        this.#clamp({
          scale: next,
          x: e.clientX - rect.left - wx * next,
          y: e.clientY - rect.top - wy * next,
        }),
      )
    } else {
      const sideways = e.shiftKey && dx === 0
      this.#set(this.#clamp({ scale, x: x - (sideways ? dy : dx), y: y - (sideways ? 0 : dy) }))
    }

    this.#settle()
  }

  /**
   * Desktop Safari's trackpad pinch zooms around the gesture point. On iOS the same fingers are also
   * pointers, which already drive the pinch, so the gesture events only stop page zoom there.
   */
  #safariGesture(e: Event) {
    e.preventDefault()

    if (this.#pointers.size) return
    // SAFETY: Safari dispatches gesture* events as GestureEvents, which carry these fields.
    const g = e as Event & { scale: number; clientX: number; clientY: number }
    const rect = this.#host.getBoundingClientRect()
    const cx = Number.isFinite(g.clientX) ? g.clientX : rect.left + this.#vw / 2
    const cy = Number.isFinite(g.clientY) ? g.clientY : rect.top + this.#vh / 2

    if (e.type === 'gesturestart') {
      this.#stop()
      this.#moving()
      this.#trackpad = { scale: this.#view.scale, ...this.#toWorld(cx, cy) }

      return
    }

    const start = this.#trackpad

    if (!start) return

    if (e.type === 'gestureend') {
      this.#trackpad = null
      this.#bounce()

      return
    }

    const scale = this.#limit(start.scale * g.scale)
    this.#set(
      this.#clamp({ scale, x: cx - rect.left - start.wx * scale, y: cy - rect.top - start.wy * scale }),
    )
  }

  #bounce() {
    const scale = this.#limit(this.#view.scale)

    if (scale === this.#view.scale) {
      this.#set(this.#clamp(this.#view))
      this.#settle()

      return
    }

    const { wx, wy } = this.#toWorld(
      this.#host.getBoundingClientRect().left + this.#vw / 2,
      this.#host.getBoundingClientRect().top + this.#vh / 2,
    )

    this.flyTo(wx, wy, scale, 180)
  }
}

/**
 * Places the world for the first paint. A reload or Back paints the view the sheet saved on this
 * history entry as `ksBracketCamera`; otherwise the whole first-round column fits the visible height,
 * never closer than full size or farther than the floor. A sheet shorter than the view sits at the top,
 * like a draw on paper. It must stay self-contained, because the server inlines its source so the sheet
 * paints at this position before hydration.
 */
function placeCamera(host: HTMLElement, p: CameraPlacement, max: number): CameraView {
  const vw = host.clientWidth
  const vh = host.clientHeight - p.inset
  const min = Math.min(1, Math.max(p.floor, Math.min(vw / p.width, vh / p.height)))
  const state: unknown = window.history.state
  const saved = state instanceof Object && 'ksBracketCamera' in state ? state.ksBracketCamera : null

  const restored =
    saved instanceof Object &&
    'scale' in saved &&
    'x' in saved &&
    'y' in saved &&
    [saved.scale, saved.x, saved.y].every((n) => Number.isFinite(n)) &&
    Number(saved.scale) > 0
      ? { scale: Math.min(max, Math.max(min, Number(saved.scale))), x: Number(saved.x), y: Number(saved.y) }
      : null

  const scale = Math.min(1, Math.max(p.floor, Math.min(vh / p.height, 1)))

  const view = clampView(
    restored ?? { scale, x: vw / 2 - p.x * scale, y: p.inset + vh / 2 - p.y * scale },
    vw,
    vh,
    p,
  )

  const world = host.firstElementChild

  if (world instanceof HTMLElement)
    world.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`

  return view

  function clampView(v: CameraView, w: number, h: number, q: CameraPlacement): CameraView {
    const margin = 24
    const sw = q.width * v.scale
    const sh = q.height * v.scale
    const x = sw <= w ? (w - sw) / 2 : Math.min(margin, Math.max(w - sw - margin, v.x))

    const y = sh <= h ? q.inset : Math.min(q.inset + margin, Math.max(q.inset + h - sh - margin, v.y))

    return { scale: v.scale, x, y }
  }
}
