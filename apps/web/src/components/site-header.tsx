import Link from "next/link";

function Logo() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 40 40"
      className="h-10 w-10 shrink-0 text-accent"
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
  );
}

/** Start page header: the app name is the page's h1. */
export function SiteHeader() {
  return (
    <header className="mb-8 flex items-start gap-4">
      <div className="mt-1">
        <Logo />
      </div>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Flaky Test Detective</h1>
        <p className="mt-1 text-muted">
          Find flaky tests from your CI reports, right in your browser.
        </p>
      </div>
    </header>
  );
}

/** Other pages: the brand links home and the page brings its own h1. */
export function BrandBar() {
  return (
    <header className="mb-6 flex items-center gap-3">
      <Logo />
      <Link href="/" className="rounded text-lg font-semibold tracking-tight hover:text-accent">
        Flaky Test Detective
      </Link>
    </header>
  );
}
