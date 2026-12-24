// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'
import BackendStatusBanner from '../BackendStatusBanner'

const FLAG = 'mindline.browser-demo.active'

describe('BackendStatusBanner demo gating', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  it('never renders the cold-start banner in browser-local demo mode', async () => {
    localStorage.setItem(FLAG, '1')
    const { container } = render(<BackendStatusBanner />)
    // The original defect: probe() was demo-gated but the 6s slow-timer was
    // not, so the fabricated "server is waking up" copy appeared in demo
    // mode. Run well past every timer in the effect.
    await act(async () => {
      vi.advanceTimersByTime(200_000)
    })
    expect(container.textContent ?? '').not.toContain('waking up')
    expect(container.textContent ?? '').not.toContain('temporarily unavailable')
    expect(container.innerHTML).toBe('')
  })

  it('does not fabricate a server dependency: zero fetch calls fire in demo mode', async () => {
    localStorage.setItem(FLAG, '1')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    render(<BackendStatusBanner />)
    await act(async () => {
      vi.advanceTimersByTime(200_000)
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
