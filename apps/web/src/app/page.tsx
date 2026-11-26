import { Importer } from "@/components/importer";

export default function Home() {
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 py-8 sm:px-6 sm:py-14">
      <header className="mb-8 flex items-start gap-4">
        <svg
          aria-hidden="true"
          viewBox="0 0 40 40"
          className="mt-1 h-10 w-10 shrink-0 text-accent"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="17" cy="17" r="10" />
          <path d="m25 25 10 10" />
          <path d="M11 17h3l2-4 3 8 2-4h2" />
        </svg>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Flaky Test Detective</h1>
          <p className="mt-1 text-muted">
            Find flaky tests from your CI reports, right in your browser.
          </p>
        </div>
      </header>
      <main>
        <Importer />
      </main>
    </div>
  );
}
