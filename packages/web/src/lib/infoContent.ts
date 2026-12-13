// Static information-page copy (TIR-2004, P2 Finding 21). Plain data, no
// JSX, so the wording can be unit-tested as text and so it only claims what
// this build really does: the candidate app has optional accounts, a
// location prompt, per-airport notification subscriptions and no analytics.

export type InfoView = 'about' | 'privacy' | 'terms' | 'contact'

export type InfoBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'missionAirports' }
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

export const GITHUB_ISSUES_URL = 'https://github.com/samuel2064/Flyby/issues'

const ABOUT: InfoPage = {
  view: 'about',
  title: 'About Flyby',
  intro: 'Airport security checkpoint wait times, reported by the travelers standing in them.',
  sections: [
    {
      title: 'What Flyby does',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Flyby shows security checkpoint wait times for US airports. Travelers in line report what the sign says; Flyby combines those reports with historical patterns to estimate waits for each checkpoint, and shows the age of every reading so you can judge how fresh it is.',
        },
        {
          kind: 'paragraph',
          text: 'When nobody has reported at a checkpoint recently, Flyby says so instead of guessing.',
        },
      ],
    },
    {
      title: 'Airports covered',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Flyby covers major US airports. The dashboard shows the airports with recent reports, and the search covers every airport in the catalog.',
        },
        {
          kind: 'paragraph',
          text: 'We are actively recruiting reporters at these airports:',
        },
        { kind: 'missionAirports' },
      ],
    },
    {
      title: 'How to help',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Flyby is only as good as its reports. If you are in a security line, tap "Report a wait time", pick the checkpoint, and enter the minutes shown. It takes a couple of taps and helps everyone behind you.',
        },
      ],
    },
    {
      title: 'Independence',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Flyby is an independent project. It is not affiliated with, operated by, or endorsed by the TSA, any airport, or any airline. For official guidance, always check the signage at your airport and the TSA\'s own tools.',
        },
      ],
    },
  ],
}

const PRIVACY: InfoPage = {
  view: 'privacy',
  title: 'Privacy',
  intro: 'What Flyby collects, what it does not, and how to reach us about it.',
  sections: [
    {
      title: 'Wait time reports',
      blocks: [
        {
          kind: 'paragraph',
          text: 'A wait time report contains the airport, the checkpoint, the wait in minutes, and the time it was submitted. If you are signed in, the report is linked to your account so the app can show your own history; if you are not signed in, the report is anonymous and cannot be traced back to you.',
        },
      ],
    },
    {
      title: 'Accounts',
      blocks: [
        {
          kind: 'paragraph',
          text: 'An account is optional: you can browse the dashboard, search airports and report wait times without one. If you create an account, we store the email address and display name you enter, plus a hashed copy of your password - never the password itself.',
        },
        {
          kind: 'paragraph',
          text: 'Your browser keeps a sign-in token in local storage so you stay logged in. Clearing site data for this site removes it and signs you out.',
        },
      ],
    },
    {
      title: 'Location',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Allowing location access during onboarding lets the airport search page use "Find nearby airports" later. When you use "Find nearby airports", the coordinates are used to find nearby airports; they are not attached to your reports.',
        },
      ],
    },
    {
      title: 'Notifications',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Push alerts are not available in this release. If your browser has notification permission for Flyby, your browser gives us a subscription address for that airport so the service can reach it when alerts launch. Switching notifications off again removes the subscription.',
        },
      ],
    },
    {
      title: 'On your device',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Your browser stores a few small preferences: that you finished the first-run tour, the airport you picked, that you dismissed the install prompt, and - if you signed in - your sign-in token and display name. You can remove all of it by clearing site data for this site.',
        },
      ],
    },
    {
      title: 'What Flyby does not do',
      blocks: [
        {
          kind: 'bullets',
          items: [
            'No advertising, and no selling of data.',
            'No analytics or tracking scripts.',
            'No reports linked to you unless you are signed in.',
            'No location access without your consent - Flyby asks for permission before using it.',
          ],
        },
      ],
    },
    {
      title: 'Where Flyby runs',
      blocks: [
        {
          kind: 'paragraph',
          text: 'The web app and the API are hosted on Render (a US cloud provider) in the Oregon region, as two separate services.',
        },
      ],
    },
    {
      title: 'Questions or requests',
      blocks: [
        {
          kind: 'paragraph',
          text: 'To ask about this policy, or to ask us to remove a report you believe is wrong, open an issue and describe it. If your question is about your own account, say so in the issue and we will look at the records we hold for that account.',
        },
        { kind: 'link', label: 'Open an issue on GitHub', href: GITHUB_ISSUES_URL },
        { kind: 'note', text: 'Last updated: December 10, 2026.' },
      ],
    },
  ],
}

const TERMS: InfoPage = {
  view: 'terms',
  title: 'Terms of use',
  intro: 'The short, plain version: Flyby is a helpful estimate, not an official source.',
  sections: [
    {
      title: 'The data is crowdsourced',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Wait times on Flyby come from traveler reports and historical patterns. They can be wrong, stale, or missing. Leave yourself a real-world buffer, and treat official airport and TSA sources as authoritative.',
        },
      ],
    },
    {
      title: 'No affiliation',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Flyby is not affiliated with the TSA, any airport, or any airline. Airport and airline names and codes are used for identification only and remain the property of their respective owners.',
        },
      ],
    },
    {
      title: 'Using Flyby',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Do not submit reports you know to be false, attempt to overload the service, or use it in a way that breaks the law. If you create an account, keep your password safe - you are responsible for activity under your login.',
        },
      ],
    },
    {
      title: 'No warranty',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Flyby is provided "as is", without warranties of any kind. To the fullest extent permitted by law, Flyby\'s operators are not liable for decisions you make using this information - including missed flights. The service may change or stop at any time.',
        },
      ],
    },
    {
      title: 'Changes',
      blocks: [
        {
          kind: 'paragraph',
          text: 'These terms may change as Flyby evolves; the "last updated" date on this page reflects the current version. Questions are welcome on the issue tracker.',
        },
        { kind: 'link', label: 'Open an issue on GitHub', href: GITHUB_ISSUES_URL },
        { kind: 'note', text: 'Last updated: December 10, 2026.' },
      ],
    },
  ],
}

const CONTACT: InfoPage = {
  view: 'contact',
  title: 'Contact',
  intro: 'Flyby is a small, independent project - here is how to reach it.',
  sections: [
    {
      title: 'Bugs, wrong data, and feature ideas',
      blocks: [
        {
          kind: 'paragraph',
          text: 'The fastest way to reach the team is the issue tracker on GitHub. Please include the airport code, the checkpoint name, the time, and what the sign said - it makes bad data much easier to trace.',
        },
        { kind: 'link', label: 'Open an issue on GitHub', href: GITHUB_ISSUES_URL },
      ],
    },
    {
      title: 'Privacy questions and requests',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Open an issue and describe your question; privacy requests are handled as such. The Privacy page lists exactly what Flyby collects (spoiler: very little - reports are anonymous unless you are signed in).',
        },
      ],
    },
    {
      title: 'Press and partnerships',
      blocks: [
        {
          kind: 'paragraph',
          text: 'For press or partnership questions, open an issue and say so in the title. Issues are read by the maintainers and routed by hand.',
        },
      ],
    },
    {
      title: 'What to expect',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Issues are triaged on a best-effort basis. There is no support hotline or phone number - anyone claiming to be "Flyby support" by phone or email is not us.',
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
