import { Link } from 'react-router-dom'

export function TermsPage() {
  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold text-slate-900 mb-6">Terms of Service</h1>
      <p className="text-slate-600 mb-4">
        These terms govern your use of Flyby (flyby-web.onrender.com), a
        crowdsourced airport security wait times platform.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Wait-time reports</h2>
      <ul className="list-disc list-inside text-slate-600 mb-4 space-y-2">
        <li>
          Reports are submitted anonymously by travelers at their own discretion
        </li>
        <li>
          Flyby does not verify the accuracy of individual reports and makes no
          guarantees about wait times shown
        </li>
        <li>
          Do not submit false, misleading, or harmful reports
        </li>
      </ul>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Use of the service</h2>
      <p className="text-slate-600 mb-4">
        Flyby is provided "as is" without warranty of any kind. Users rely on
        wait-time information at their own risk. Always allow additional time
        for airport security screening.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Changes</h2>
      <p className="text-slate-600 mb-4">
        We may update these terms at any time. Continued use of Flyby
        constitutes acceptance of the updated terms.
      </p>
      <nav className="mt-8">
        <Link to="/" className="text-brand hover:underline">Back to home</Link>
      </nav>
    </div>
  )
}
