import { describe, expect, it } from 'vitest'

// TIR-1975: the reporter recruitment page (/join and /reporter in this deploy
// tree) is the public acquisition surface the Reddit/Instagram funnel points
// at. It used to promise a Premium tier with a price and a trial, spike
// alerts, an ad-free map, journey planning, lane picking and an offline
// report queue — none of which exist in production.
//
// Premium is post-launch (TIR-1760), push/alerts are not live (TIR-1758),
// the report sheet has no lane picker and nothing queues offline. QA
// re-verifies the served page with a claim probe set after every deploy, so
// this test pins the same claim set in CI so the copy cannot silently come
// back between deploys.

import reporterRecruitSource from '../components/ReporterRecruit.tsx?raw'

// The assertions run against the rendered copy, so source comments (which
// explain WHY the copy is what it is) are stripped first, and JSX line
// wrapping is collapsed the way the browser collapses it.
const SOURCE = reporterRecruitSource
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  .replace(/\s+/g, ' ')

// Claims the product cannot deliver. Any match in the recruitment page copy
// is a false promise on a live page.
const UNSUPPORTED_CLAIMS: Array<[string, RegExp]> = [
  ['Premium tier', /Premium/i],
  ['premium price', /\$4\.99/],
  ['trial period', /30-day trial/i],
  ['premium for reporters', /free for active reporters/i],
  ['spike alerts', /spike alert/i],
  ['alerts included', /alerts? (are |is )?included/i],
  ['ad-free', /ad-free/i],
  ['live map', /live map/i],
  ['journey planning', /journey planning/i],
  ['leave-now', /leave-now/i],
  ['lane picker', /pick your lane/i],
  ['offline queue', /queues? offline/i],
  ['works offline', /works offline/i],
  ['sends on reconnect', /sends when you reconnect/i],
  ['offline queueing', /queues on your device/i],
]

// The copy approved on TIR-1921 (CEO) and co-signed on TIR-1922 (QA).
const APPROVED_COPY: Array<[string, string]> = [
  [
    'hero',
    'Report the wait while you walk through it - and keep the wait times accurate for everyone behind you.',
  ],
  [
    'what you get',
    'Reporting is free, forever. You help every traveler behind you get an honest number - that is the whole deal.',
  ],
  [
    'step 3 title',
    'Keep it honest',
  ],
  [
    'step 3 body',
    'Every report you file makes the wait-time number right for the next traveler in line. That is the whole deal.',
  ],
  [
    'step 2 body',
    'Open the report sheet, tap the wait you just stood, submit. It takes about 10 seconds.',
  ],
  [
    'what you do',
    'Open your checkpoint, tap the wait you just stood, submit. About 10 seconds.',
  ],
  [
    'account faq',
    'No. Reports are anonymous and free for everyone - no account needed.',
  ],
]

describe('reporter recruitment claims (TIR-1975)', () => {
  it('makes no claim the product cannot deliver', () => {
    for (const [label, pattern] of UNSUPPORTED_CLAIMS) {
      expect(SOURCE, `unsupported claim on the recruitment page: ${label}`).not.toMatch(
        pattern,
      )
    }
  })

  it('ships the approved copy', () => {
    for (const [label, text] of APPROVED_COPY) {
      expect(SOURCE, `approved copy missing: ${label}`).toContain(text)
    }
  })

  it('does not advertise an alerts section or an alert settings link', () => {
    expect(SOURCE).not.toMatch(/Spike alerts that matter/i)
    expect(SOURCE).not.toMatch(/Manage alert settings/i)
    expect(SOURCE).not.toMatch(/Quiet hours/i)
  })
})
