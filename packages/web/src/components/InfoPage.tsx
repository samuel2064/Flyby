import { Link } from "react-router-dom";
import { missionAirports } from "../data/airports";
import { usePageMeta } from "../hooks/usePageMeta";
import { INFO_CONTENT, type InfoBlock, type InfoView } from "../lib/infoContent";

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-brand font-semibold underline underline-offset-2 hover:text-brandDark transition"
    >
      {children}
    </a>
  );
}

function Block({ block }: { block: InfoBlock }) {
  switch (block.kind) {
    case "paragraph":
      return <p className="text-slate-600 mb-4">{block.text}</p>;
    case "note":
      return <p className="text-xs text-slate-500 mb-4">{block.text}</p>;
    case "bullets":
      return (
        <ul className="list-disc list-inside text-slate-600 mb-4 space-y-2">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "missionAirports":
      return (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 mb-4">
          {missionAirports().map((airport) => (
            <li key={airport.code} className="text-slate-600">
              <span className="font-semibold text-gray-900">{airport.code}</span> - {airport.name} ({airport.city})
            </li>
          ))}
        </ul>
      );
    case "link":
      return (
        <p className="mb-4">
          <ExternalLink href={block.href}>{block.label}</ExternalLink>
        </p>
      );
    default:
      return null;
  }
}

/**
 * Static information page (about / privacy / terms / contact). The copy lives
 * in lib/infoContent.ts; this component only renders it.
 */
export default function InfoPage({ view }: { view: InfoView }) {
  const page = INFO_CONTENT[view];
  usePageMeta(view);

  return (
    <article className="max-w-3xl mx-auto py-8">
      <h1 className="text-3xl font-bold text-gray-900 mb-4">{page.title}</h1>
      <p className="text-slate-600 mb-6">{page.intro}</p>

      {page.sections.map((section) => (
        <section key={section.title} className="mb-6">
          <h2 className="text-xl font-semibold text-gray-900 mb-2">{section.title}</h2>
          {section.blocks.map((block, index) => (
            <Block key={`${section.title}-${index}`} block={block} />
          ))}
        </section>
      ))}

      <nav className="mt-8">
        <Link
          to="/"
          className="inline-block bg-brand text-white px-6 py-3 rounded-lg font-semibold hover:bg-brandDark transition min-h-[44px]"
        >
          Back to the dashboard
        </Link>
      </nav>
    </article>
  );
}
