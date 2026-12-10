// Static information-page copy (TIR-2004, P2 Finding 21). Kept in a plain
// module - no JSX - so the wording can be unit-tested without a DOM and so
// the production and candidate trees can state only what each build really
// does. Every claim here must match this tree: the production web app has no
// accounts, no location prompt and no report queue.

import { AIRPORTS } from '../data/airports'
import { launchAirports } from './launchAirports'
import { GITHUB_ISSUES_URL } from './siteLinks'

export type InfoView = 'about' | 'privacy' | 'terms' | 'contact'

export type InfoBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'airports' }
  | { kind: 'launchAirports' }
  | { kind: 'link'; label: string; href: string }

export interface InfoSection {
  title: string
  blocks: InfoBlock[]
}

export interface InfoPage {
  view: InfoView
  title: string
  intro: string
  sections: InfoSection[]
}

export const INFO_VIEWS: ReadonlyArray<readonly [InfoView, string]> = [
  ['about', 'About'],
  ['privacy', 'Privacy'],
  ['terms', 'Terms'],
  ['contact', 'Contact'],
]

const AIRPORT_COUNT = AIRPORTS.length
const LAUNCH_AIRPORT_COUNT = launchAirports().length

function fill(text: string): string {
  return text
    .replace(/\{airportCount\}/g, String(AIRPORT_COUNT))
    .replace(/\{launchAirportCount\}/g, String(LAUNCH_AIRPORT_COUNT))
}

const ABOUT: InfoPage = {
  view: 'about',
  title: 'About Flyby',
  intro: fill(
    'Airport security checkpoint wait times, reported by the travelers standing in them.',
  ),
  sections: [
    {
      title: 'What Flyby does',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Flyby shows security checkpoint wait times for {airportCount} US airports. Travelers in line report what the sign says; Flyby combines those reports with historical patterns to estimate waits for each checkpoint, and shows the age of every reading so you can judge how fresh it is.',
          ),
        },
        {
          kind: 'paragraph',
          text: fill(
            'When nobody has reported at a checkpoint recently, Flyby says so instead of guessing.',
          ),
        },
      ],
    },
    {
      title: 'Airports covered',
      blocks: [
        { kind: 'paragraph', text: fill('Flyby tracks these {airportCount} airports:') },
        { kind: 'airports' },
        {
          kind: 'paragraph',
          text: fill(
            'We are actively recruiting reporters at these {launchAirportCount} airports:',
          ),
        },
        { kind: 'launchAirports' },
      ],
    },
    {
      title: 'How to help',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Flyby is only as good as its reports. If you are in a security line, tap "Report a wait time", pick the checkpoint, and enter the minutes shown. It takes a couple of taps and helps everyone behind you.',
          ),
        },
      ],
    },
    {
      title: 'Independence',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Flyby is an independent project. It is not affiliated with, operated by, or endorsed by the TSA, any airport, or any airline. For official guidance, always check the signage at your airport and the TSA\'s own tools.',
          ),
        },
      ],
    },
  ],
}

const PRIVACY: InfoPage = {
  view: 'privacy',
  title: 'Privacy',
  intro: fill('What Flyby collects, what it does not, and how to reach us about it.'),
  sections: [
    {
      title: 'Wait time reports',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'A wait time report contains the airport, the checkpoint, the wait in minutes, and the time it was submitted. The app sends no name, email address, or account with it, so a report cannot be traced back to the traveler who sent it.',
          ),
        },
      ],
    },
    {
      title: 'No accounts',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'This version of Flyby has no accounts and no login. There is nothing to create, and reports are not tied to any identity.',
          ),
        },
      ],
    },
    {
      title: 'Location',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'The web app never asks for your location and has no location prompt, so Flyby does not know where you are.',
          ),
        },
      ],
    },
    {
      title: 'On your device',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Flyby stores one preference in your browser storage: that you dismissed the install prompt. Nothing else is kept on your device, and you can remove it by clearing site data for flyby-web.onrender.com.',
          ),
        },
      ],
    },
    {
      title: 'What Flyby does not do',
      blocks: [
        {
          kind: 'bullets',
          items: [
            fill('No advertising, and no selling of data.'),
            fill('No reports tied to your identity.'),
            fill('No location collection.'),
            fill('No analytics or tracking scripts.'),
          ],
        },
      ],
    },
    {
      title: 'Where Flyby runs',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'The app and API are hosted on Render (a US cloud provider). Requests from your browser go to flyby-web.onrender.com and flyby-api.onrender.com.',
          ),
        },
      ],
    },
    {
      title: 'Questions or requests',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'To ask about this policy, or to ask us to remove a report you believe is wrong, open an issue and describe it. Reports carry no identity, so we cannot look up "yours", but our moderators can delete a specific report if it is wrong or abusive.',
          ),
        },
        { kind: 'link', label: fill('Open an issue on GitHub'), href: GITHUB_ISSUES_URL },
        { kind: 'note', text: fill('Last updated: December 10, 2026.') },
      ],
    },
  ],
}

const TERMS: InfoPage = {
  view: 'terms',
  title: 'Terms of use',
  intro: fill(
    'The short, plain version: Flyby is a helpful estimate, not an official source.',
  ),
  sections: [
    {
      title: 'The data is crowdsourced',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Wait times on Flyby come from traveler reports and historical patterns. They can be wrong, stale, or missing. Leave yourself a real-world buffer, and treat official airport and TSA sources as authoritative.',
          ),
        },
      ],
    },
    {
      title: 'No affiliation',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Flyby is not affiliated with the TSA, any airport, or any airline. Airport and airline names and codes are used for identification only and remain the property of their respective owners.',
          ),
        },
      ],
    },
    {
      title: 'Using Flyby',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Do not submit reports you know to be false, attempt to overload the service, or use it in a way that breaks the law.',
          ),
        },
      ],
    },
    {
      title: 'No warranty',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Flyby is provided "as is", without warranties of any kind. To the fullest extent permitted by law, Flyby\'s operators are not liable for decisions you make using this information - including missed flights. The service may change or stop at any time.',
          ),
        },
      ],
    },
    {
      title: 'Changes',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'These terms may change as Flyby evolves; the "last updated" date on this page reflects the current version. Questions are welcome on the issue tracker.',
          ),
        },
        { kind: 'link', label: fill('Open an issue on GitHub'), href: GITHUB_ISSUES_URL },
        { kind: 'note', text: fill('Last updated: December 10, 2026.') },
      ],
    },
  ],
}

const CONTACT: InfoPage = {
  view: 'contact',
  title: 'Contact',
  intro: fill('Flyby is a small, independent project - here is how to reach it.'),
  sections: [
    {
      title: 'Bugs, wrong data, and feature ideas',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'The fastest way to reach the team is the issue tracker on GitHub. Please include the airport code, the checkpoint name, the time, and what the sign said - it makes bad data much easier to trace.',
          ),
        },
        { kind: 'link', label: fill('Open an issue on GitHub'), href: GITHUB_ISSUES_URL },
      ],
    },
    {
      title: 'Privacy questions and requests',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Open an issue and describe your question; privacy requests are handled as such. The Privacy page lists exactly what Flyby collects (spoiler: very little - reports are anonymous).',
          ),
        },
      ],
    },
    {
      title: 'Press and partnerships',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'For press or partnership questions, open an issue and say so in the title. Issues are read by the maintainers and routed by hand.',
          ),
        },
      ],
    },
    {
      title: 'What to expect',
      blocks: [
        {
          kind: 'paragraph',
          text: fill(
            'Issues are triaged on a best-effort basis. There is no support hotline or phone number - anyone claiming to be "Flyby support" by phone or email is not us.',
          ),
        },
      ],
    },
  ],
}

export const INFO_CONTENT: Record<InfoView, InfoPage> = {
  about: ABOUT,
  privacy: PRIVACY,
  terms: TERMS,
  contact: CONTACT,
}
