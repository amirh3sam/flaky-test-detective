import Link from "next/link";

// Our own page: Next's default 404 uses inline styles, which the Content Security Policy blocks.
export default function NotFound() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">This page could not be found</h1>
      <p className="mt-2 text-muted">Flaky Test Detective has a single page.</p>
      <p className="mt-4">
        <Link href="/" className="font-medium text-accent underline underline-offset-2">
          Back to the start
        </Link>
      </p>
    </div>
  );
}
