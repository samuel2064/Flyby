import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  requestLocationPermission,
  requestNotificationPermission,
} from '../src/onboarding/permissions'

// The onboarding's permission buttons used to flip a local label and call it
// granted. These helpers ask the browser, so the prompt can say what actually
// happened - including "this browser will not do that".

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('onboarding permission requests', () => {
  it('reports granted when the browser shares the location', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (success: () => void) => success(),
      },
    })
    await expect(requestLocationPermission()).resolves.toBe('granted')
  })

  it('reports denied when the traveler refuses the location', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_success: () => void, failure: () => void) => failure(),
      },
    })
    await expect(requestLocationPermission()).resolves.toBe('denied')
  })

  it('reports unavailable when the browser has no geolocation', async () => {
    vi.stubGlobal('navigator', {})
    await expect(requestLocationPermission()).resolves.toBe('unavailable')
  })

  it('never throws when the geolocation call blows up', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: () => {
          throw new Error('boom')
        },
      },
    })
    await expect(requestLocationPermission()).resolves.toBe('unavailable')
  })

  it('reports the notification permission the browser gives', async () => {
    vi.stubGlobal('Notification', {
      requestPermission: () => Promise.resolve('granted'),
    })
    await expect(requestNotificationPermission()).resolves.toBe('granted')
  })

  it('reports denied when notifications are refused', async () => {
    vi.stubGlobal('Notification', {
      requestPermission: () => Promise.resolve('denied'),
    })
    await expect(requestNotificationPermission()).resolves.toBe('denied')
  })

  it('reports unavailable when the browser cannot ask for notifications', async () => {
    vi.stubGlobal('Notification', undefined)
    await expect(requestNotificationPermission()).resolves.toBe('unavailable')
  })

  it('never claims notifications are enabled when the request fails', async () => {
    vi.stubGlobal('Notification', {
      requestPermission: () => Promise.reject(new Error('nope')),
    })
    await expect(requestNotificationPermission()).resolves.toBe('denied')
  })
})
