/**
 * Oracles for the SSE wire-format parser (services/authSSE.ts).
 *
 * Why pinned: dispatchSSEBlock is the frame layer for every real-time stream
 * in the app — action events, the server log mirror. Framing bugs here don't
 * error visibly; they silently drop or corrupt live events, which looks
 * exactly like "the backend stopped sending". The SSE format has sharp edges
 * (multi-line data concatenation, comment heartbeats, event: field defaulting)
 * that a refactor can subtly break.
 */
import { describe, it, expect, vi } from 'vitest'
import { dispatchSSEBlock, sseRetryDelayMs } from '../authSSE'

describe('SSE wire-format parsing contract', () => {
  it('a simple data line dispatches as a message event', () => {
    const onEvent = vi.fn()
    dispatchSSEBlock('data: hello', onEvent)
    expect(onEvent).toHaveBeenCalledWith('message', 'hello')
  })

  it('named events carry their event name', () => {
    const onEvent = vi.fn()
    dispatchSSEBlock('event: action-reminder\ndata: {"id":1}', onEvent)
    expect(onEvent).toHaveBeenCalledWith('action-reminder', '{"id":1}')
  })

  it('multi-line data joins with newlines — JSON pretty-printed payloads survive', () => {
    const onEvent = vi.fn()
    dispatchSSEBlock('data: line one\ndata: line two', onEvent)
    expect(onEvent).toHaveBeenCalledWith('message', 'line one\nline two')
  })

  it('comment heartbeat lines are skipped, not dispatched as data', () => {
    const onEvent = vi.fn()
    dispatchSSEBlock(': heartbeat\n\n', onEvent)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('CRLF line endings parse identically to LF', () => {
    const onEvent = vi.fn()
    dispatchSSEBlock('event: ping\r\ndata: pong', onEvent)
    expect(onEvent).toHaveBeenCalledWith('ping', 'pong')
  })

  it('a block with no data lines never dispatches', () => {
    const onEvent = vi.fn()
    dispatchSSEBlock('event: lonely-event', onEvent)
    expect(onEvent).not.toHaveBeenCalled()
  })
})


describe('SSE reconnect backoff contract', () => {
  it('starts at the configured base delay for the first rapid failure', () => {
    expect(sseRetryDelayMs(2000, 1)).toBe(2000)
    expect(sseRetryDelayMs(5000, 1)).toBe(5000)
  })

  it('doubles consecutive rapid failures instead of fixed-rate polling', () => {
    expect(sseRetryDelayMs(2000, 2)).toBe(4000)
    expect(sseRetryDelayMs(2000, 3)).toBe(8000)
    expect(sseRetryDelayMs(2000, 4)).toBe(16000)
  })

  it('caps long failure chains at thirty seconds', () => {
    expect(sseRetryDelayMs(2000, 5)).toBe(30000)
    expect(sseRetryDelayMs(5000, 8)).toBe(30000)
  })

  it('normalizes malformed counts to the first retry rather than zero-delay loops', () => {
    expect(sseRetryDelayMs(2000, 0)).toBe(2000)
    expect(sseRetryDelayMs(2000, Number.NaN)).toBe(2000)
  })
})
