import { Link } from 'react-router-dom'

export function PrivacyPage() {
  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold text-slate-900 mb-6">Privacy Policy</h1>
      <p className="text-slate-600 mb-4">
        Flyby is a crowdsourced airport security wait times platform. We do not
        collect personally identifiable information from visitors to this
        website.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">What we collect</h2>
      <ul className="list-disc list-inside text-slate-600 mb-4 space-y-2">
        <li>
          Anonymous wait-time reports submitted by travelers (airport code,
          wait time, timestamp)
        </li>
        <li>No name, email, flight number, or travel details are collected</li>
        <li>No cookies or tracking pixels are used</li>
      </ul>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">How we use it</h2>
      <p className="text-slate-600 mb-4">
        Wait-time reports are aggregated and displayed publicly to help
        travelers plan their airport arrival. No individual report is
        attributable to a specific person.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Contact</h2>
      <p className="text-slate-600 mb-4">
        Questions about this privacy policy: <a href="/contact">Contact us</a>
      </p>
      <nav className="mt-8">
        <Link to="/" className="text-brand hover:underline">Back to home</Link>
      </nav>
    </div>
  )
}
