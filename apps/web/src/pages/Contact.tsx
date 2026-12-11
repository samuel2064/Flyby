import { Link } from 'react-router-dom'

export function ContactPage() {
  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold text-slate-900 mb-6">Contact Flyby</h1>
      <p className="text-slate-600 mb-4">
        Have questions, feedback, or want to report an issue with the site?
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Get in touch</h2>
      <p className="text-slate-600 mb-4">
        Email: <a href="mailto:support@flyby-web.onrender.com">support@flyby-web.onrender.com</a>
      </p>
      <p className="text-slate-600 mb-4">
        For data accuracy concerns about a specific airport wait time, please
        include the airport code and approximate time of your report.
      </p>
      <h2 className="text-xl font-semibold text-slate-900 mt-6 mb-2">Report a bug</h2>
      <p className="text-slate-600 mb-4">
        Describe the issue, the page you were on, and what you expected to
        happen.
      </p>
      <nav className="mt-8">
        <Link to="/" className="text-brand hover:underline">Back to home</Link>
      </nav>
    </div>
  )
}
