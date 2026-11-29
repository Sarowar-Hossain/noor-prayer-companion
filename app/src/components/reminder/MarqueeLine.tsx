import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from '@/hooks/use-reduced-motion'
import { marqueeOffset } from '@/lib/reminder'

/**
 * One line of text that fits its box. When the text is wider it scrolls slowly (pause, scroll,
 * pause, restart), stops while hovered, and falls back to an ellipsis under reduced motion.
 */
export function MarqueeLine({ text, rtl, className }: { text: string; rtl?: boolean; className?: string }) {
  const boxRef = useRef<HTMLSpanElement>(null)
  const innerRef = useRef<HTMLSpanElement>(null)
  const hoveredRef = useRef(false)
  const [overflow, setOverflow] = useState(0)
  const reduced = useReducedMotion()

  useLayoutEffect(() => {
    const measure = () => {
      const box = boxRef.current
      const inner = innerRef.current
      if (!box || !inner) return
      setOverflow(Math.max(0, Math.ceil(inner.scrollWidth - box.clientWidth)))
    }
    measure()
    if (typeof ResizeObserver === 'undefined' || !boxRef.current) return
    const observer = new ResizeObserver(measure)
    observer.observe(boxRef.current)
    return () => observer.disconnect()
  }, [text])

  const animate = overflow > 0 && !reduced
  useEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    inner.style.transform = ''
    if (!animate) return
    let frame = 0
    let elapsed = 0
    let last = performance.now()
    const direction = rtl ? 1 : -1
    const tick = (now: number) => {
      if (!hoveredRef.current) elapsed += now - last
      last = now
      inner.style.transform = `translateX(${direction * marqueeOffset(elapsed, overflow)}px)`
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [animate, overflow, rtl, text])

  return <span
    ref={boxRef}
    className={`marquee-line${animate ? ' is-scrolling' : ''}${className ? ` ${className}` : ''}`}
    dir={rtl ? 'rtl' : 'auto'}
    lang={rtl ? 'ar' : undefined}
    onPointerEnter={() => { hoveredRef.current = true }}
    onPointerLeave={() => { hoveredRef.current = false }}
  >
    <span ref={innerRef} className="marquee-inner">{text}</span>
  </span>
}
