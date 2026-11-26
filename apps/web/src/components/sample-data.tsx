"use client";

import { SAMPLES, type Sample } from "../../scripts/samples.mjs";

const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-60";

export function SampleData({ busy, onLoad }: { busy: boolean; onLoad: (sample: Sample) => void }) {
  return (
    <section aria-labelledby="sample-heading" className="mt-6" data-testid="sample-data">
      <h2 id="sample-heading" className="text-sm font-semibold">
        No reports at hand?
      </h2>
      <p className="mt-1 text-sm text-muted">
        Try it on real CI reports that are bundled with the app. Nothing is saved.
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        {SAMPLES.map((sample) => (
          <button
            key={sample.id}
            type="button"
            className={buttonClass}
            disabled={busy}
            data-testid={`sample-${sample.id}`}
            onClick={() => onLoad(sample)}
          >
            {sample.button}
          </button>
        ))}
      </div>
      <details className="mt-3 text-sm" data-testid="sample-about">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-accent underline underline-offset-2">
          About these samples
        </summary>
        <div className="space-y-4 pb-2">
          {SAMPLES.map((sample) => (
            <div key={sample.id}>
              <h3 className="font-semibold">{sample.label}</h3>
              <p className="mt-1 text-muted">{sample.summary}</p>
              <p className="mt-2 font-medium">What to look for</p>
              <ul className="list-disc space-y-1 pl-5 text-muted">
                {sample.planted.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="mt-2 text-muted">
                <span className="font-medium text-ink">Source:</span> {sample.source}{" "}
                <span className="font-medium text-ink">Licence:</span> {sample.licence}
                {sample.licenceUrl && (
                  <>
                    {" "}
                    <a
                      href={sample.licenceUrl}
                      rel="noreferrer"
                      className="text-accent underline underline-offset-2"
                    >
                      Read the licence
                    </a>
                  </>
                )}{" "}
                {sample.modified}
              </p>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
