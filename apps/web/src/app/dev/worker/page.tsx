import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkerProbe } from "./worker-probe";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Test harness only: built with NEXT_PUBLIC_E2E=1, a 404 in every other build. */
export default function WorkerProbePage() {
  if (process.env.NEXT_PUBLIC_E2E !== "1") notFound();
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-2xl font-semibold">Parse worker probe</h1>
      <p className="mt-2 text-sm">Developer page for the e2e test. The dropzone replaces it.</p>
      <WorkerProbe />
    </main>
  );
}
