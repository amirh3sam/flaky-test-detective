import type { Metadata } from "next";
import { Suspense } from "react";
import { ProjectView } from "@/components/project-view";
import { BrandBar } from "@/components/site-header";

export const metadata: Metadata = { title: "Project overview · Flaky Test Detective" };

// One local project, so this is a plain static route (no [id]): the CSP hashes only cover
// prerendered pages. useSearchParams (the tab) needs the Suspense boundary to stay static.
export default function ProjectPage() {
  return (
    <div className="mx-auto min-h-screen max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <BrandBar />
      <main>
        <h1 className="text-2xl font-semibold tracking-tight">Project overview</h1>
        <Suspense fallback={<p className="mt-4 text-sm text-muted">Loading the report…</p>}>
          <ProjectView />
        </Suspense>
      </main>
    </div>
  );
}
