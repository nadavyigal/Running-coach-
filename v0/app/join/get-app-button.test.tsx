import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GetAppButton } from './get-app-button'

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value })

afterEach(cleanup)

describe('GetAppButton', () => {
  it('copies the code and keeps the App Store link working', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard({ writeText })
    render(<GetAppButton code="K7M2QX" />)
    const link = screen.getByRole('link') as HTMLAnchorElement
    expect(new URL(link.href).hostname).toBe('apps.apple.com')
    // fireEvent returns false when the click was cancelled: it must not be.
    expect(fireEvent.click(link)).toBe(true)
    expect(writeText).toHaveBeenCalledWith('K7M2QX')
  })

  it('still opens the App Store when copying is blocked or missing', () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) })
    render(<GetAppButton code="K7M2QX" />)
    expect(fireEvent.click(screen.getByRole('link'))).toBe(true)
    setClipboard(undefined)
    expect(fireEvent.click(screen.getByRole('link'))).toBe(true)
  })
})
