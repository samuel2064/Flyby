import { Link } from 'react-router-dom'

export function AboutPage() {
  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold text-slate-900 mb-6">About Flyby</h1>
      <p className="text-slate-600 mb-4">
        Flyby is a crowdsourced airport security wait times platform built by
        travelers, for travelers.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Our mission</h2>
      <p className="text-slate-600 mb-4">
        Help travelers avoid long security lines by sharing real-time wait
        reports from airports across the United States.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">How it works</h2>
      <ul className="list-disc list-inside text-slate-600 mb-4 space-y-2">
        <li>Travelers submit wait times after clearing security</li>
        <li>Reports are aggregated by airport and shown publicly</li>
        <li>Data is grouped by freshness: live now, historical, or awaiting first report</li>
      </ul>
      <nav className="mt-8">
        <Link to="/" className="text-brand hover:underline">Back to home</Link>
      </nav>
    </div>
  )
}
