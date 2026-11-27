import Link from "next/link";
import { BrandBar } from "@/components/site-header";

// Our own page: Next's default 404 uses inline styles, which the Content Security Policy blocks.
export default function NotFound() {
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 py-8 sm:px-6 sm:py-14">
      <BrandBar />
      <main>
        <h1 className="text-2xl font-semibold tracking-tight">This page could not be found</h1>
        <p className="mt-2 text-muted">There is no page at this address.</p>
        <p className="mt-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-2"
          >
            Back to the start
          </Link>
        </p>
      </main>
    </div>
  );
}
