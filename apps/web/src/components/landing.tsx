// Landing content (FR-15), below the importer. Static server component: no state, no inline styles.
// Wording rules and sources: docs/DECISIONS.md "Landing content (FR-15)" and docs/COMPETITORS.md.

const CHECKED = "2026-11-27";

type Mark = "yes" | "no" | "part" | "unknown";

interface Cell {
  mark: Mark;
  text: string;
}

interface Tool {
  name: string;
  /** A short label under the name, e.g. the kind of tool. */
  kind: string;
  runs: string;
  account: Cell;
  history: Cell;
  retry: Cell;
  free: Cell;
  notes: string;
  self?: boolean;
}

const TOOLS: Tool[] = [
  {
    name: "Flaky Test Detective",
    kind: "this app",
    self: true,
    runs: "In your browser (installable, works offline)",
    account: { mark: "no", text: "No account, nothing uploaded" },
    history: { mark: "yes", text: "Yes: drop files, GitHub fetch, or a CLI bundle" },
    retry: { mark: "yes", text: "Yes" },
    // The repo becomes public under MIT at launch (M2); until then it is free to use, not yet open source.
    free: { mark: "yes", text: "Yes, free (MIT at launch)" },
    notes:
      "Per-test timelines, failure clusters, Markdown and quarantine export. JUnit XML, Playwright JSON and Cucumber JSON for now. No team dashboard or alerts.",
  },
  {
    name: "Flakiness.io",
    kind: "hosted",
    runs: "Hosted (self-hosting offered)¹",
    account: { mark: "yes", text: "Account and upload for cross-run results" },
    history: { mark: "part", text: "Old runs can be uploaded one by one" },
    retry: { mark: "yes", text: "Yes, flips on the same commit" },
    free: { mark: "yes", text: "Yes: 1 GB, 90 days; paid from $49" },
    notes:
      'Reads JUnit through a bridge or native reporters. We did not test cross-run results or what "flakiness show" sends.',
  },
  {
    name: "Trunk Flaky Tests",
    kind: "hosted",
    runs: "Hosted (CLI and API key)",
    account: { mark: "yes", text: "Yes, upload with an API key" },
    history: { mark: "unknown", text: "Not checked²" },
    retry: { mark: "yes", text: "Yes, pass-on-retry monitor" },
    free: { mark: "yes", text: "Yes, up to 5 committers" },
    notes: "Quarantine is included. Reads JUnit.",
  },
  {
    name: "Allure Report 3",
    kind: "local npm tool",
    runs: "On your machine (npm)",
    account: { mark: "no", text: "No" },
    history: {
      mark: "part",
      text: "Only if you generate run by run, in order, and keep the history file",
    },
    retry: { mark: "no", text: "Not across runs" },
    free: { mark: "yes", text: "Yes" },
    notes:
      "Its Flaky mark ignores retry-pass flakes (0 of 3 on real Kafka data) and it doesn't track retries across runs. A per-run Retried mark exists.",
  },
  {
    name: "flakemap",
    kind: "Python CLI",
    runs: "On your machine (CLI from PyPI)",
    account: { mark: "no", text: "No" },
    history: { mark: "yes", text: "Yes, a history of reports" },
    retry: { mark: "yes", text: "Yes, recovered and exhausted attempts" },
    free: { mark: "yes", text: "Yes, MIT" },
    notes:
      "Wilson intervals, change points, HTML, Markdown and JSON output. A browser UI or GitHub fetch: not seen².",
  },
  {
    name: "CI built-ins",
    kind: "CircleCI, GitLab",
    runs: "Inside your CI",
    account: { mark: "part", text: "Your CI account; no extra upload" },
    history: { mark: "part", text: "Only that CI's own history" },
    retry: { mark: "part", text: "CircleCI: yes (same commit). GitLab: no" },
    free: { mark: "part", text: "GitLab: yes. CircleCI: plan-based" },
    notes:
      "CircleCI Test Insights is for CircleCI users. GitLab test reports show failure counts only, with no flake detection.",
  },
];

const SOURCES: { label: string; href: string }[] = [
  { label: "Flakiness.io pricing", href: "https://flakiness.io/pricing" },
  { label: "Trunk Flaky Tests", href: "https://trunk.io/flaky-tests" },
  { label: "Allure Report docs", href: "https://allurereport.org/docs/" },
  { label: "flakemap on PyPI", href: "https://pypi.org/project/flakemap/" },
  {
    label: "CircleCI Test Insights",
    href: "https://circleci.com/docs/guides/insights/insights-tests/",
  },
  {
    label: "GitLab unit test reports",
    href: "https://docs.gitlab.com/ci/testing/unit_test_reports/",
  },
];

const linkClass = "text-accent underline underline-offset-2";
const h2Class = "text-xl font-semibold tracking-tight";

const ICON_PATH: Record<Mark, string> = {
  yes: "m3 8.5 3.2 3L13 4.5",
  no: "m4 4 8 8M12 4l-8 8",
  part: "M3.5 8h9",
  unknown: "M6 6.2a2 2 0 1 1 3 1.7c-.7.4-1 .8-1 1.6M8 12v.1",
};
const ICON_COLOR: Record<Mark, string> = {
  yes: "text-ok",
  no: "text-danger",
  part: "text-warn",
  unknown: "text-muted",
};

/** A tick, cross, dash or question mark. Decorative: the words next to it carry the answer. */
function Glyph({ mark, className = "" }: { mark: Mark; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={`h-4 w-4 shrink-0 ${ICON_COLOR[mark]} ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATH[mark]} />
    </svg>
  );
}

function ResultCell({ cell }: { cell: Cell }) {
  return (
    <td className="px-3 py-3 align-top">
      <span className="flex gap-2">
        <Glyph mark={cell.mark} className="mt-0.5" />
        <span>{cell.text}</span>
      </span>
    </td>
  );
}

/** "Needs an account" is a cost, not good or bad, so this column is words only (no tick or cross). */
function PlainCell({ cell }: { cell: Cell }) {
  return <td className="px-3 py-3 align-top">{cell.text}</td>;
}

const RUNS = [
  { run: "Run 1", result: "pass", ok: true },
  { run: "Run 2", result: "fail", ok: false },
  { run: "Run 3", result: "pass", ok: true },
];

function WhatIsFlaky() {
  return (
    <section aria-labelledby="what-flaky" data-testid="landing-what">
      <h2 id="what-flaky" className={h2Class}>
        What is a flaky test?
      </h2>
      <p className="mt-3 max-w-prose">
        A flaky test passes and fails on the same code. Nothing in the change explains it: a race, a
        timeout, shared state, a slow service. Teams add retries so the build goes green, and that
        hides the problem. The test keeps wasting time, and people stop trusting red builds.
      </p>
      <figure className="mt-4 max-w-md rounded-xl border border-line bg-surface p-4">
        <figcaption className="text-sm font-medium">
          One test, three runs, the same commit <code className="font-mono">a1b2c3d</code>
        </figcaption>
        <ol className="mt-3 space-y-1.5 font-mono text-sm">
          {RUNS.map((r) => (
            <li key={r.run} className="flex items-center gap-2">
              <span className="w-14 text-muted">{r.run}</span>
              <Glyph mark={r.ok ? "yes" : "no"} />
              <span>{r.result}</span>
              {!r.ok && <span className="text-muted">then passed on retry, build green</span>}
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted">
          The retry hid the failure. This tool still counts it.
        </p>
      </figure>
    </section>
  );
}

const STEPS = [
  {
    title: "Bring reports",
    body: "Drop JUnit XML, Playwright JSON or Cucumber JSON files, a folder or a .zip. Or fetch GitHub Actions artifacts, or open a bundle made by the CLI.",
  },
  {
    title: "Runs are merged by test",
    body: "Every test is followed across runs, including retries inside a run.",
  },
  {
    title: "Score, cluster, export",
    body: "Get a flakiness score, failure clusters, slow tests and a timeline per test. Export a Markdown report or a quarantine list.",
  },
];

function HowItWorks() {
  return (
    <section aria-labelledby="how-works" data-testid="landing-how">
      <h2 id="how-works" className={h2Class}>
        How it works
      </h2>
      <ol className="mt-4 grid gap-3 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="rounded-xl border border-line bg-surface p-4">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-accent-soft font-mono text-sm font-semibold text-accent"
            >
              {i + 1}
            </span>
            <h3 className="mt-2 font-semibold">{step.title}</h3>
            <p className="mt-1 text-sm text-muted">{step.body}</p>
          </li>
        ))}
      </ol>
      <p className="mt-4 font-medium" data-testid="landing-privacy">
        Nothing is uploaded. Your reports stay in your browser.
      </p>
    </section>
  );
}

function Compare() {
  return (
    <section aria-labelledby="how-compares" data-testid="landing-compare">
      <h2 id="how-compares" className={h2Class}>
        How it compares
      </h2>
      <p className="mt-3 max-w-prose text-muted">
        Several good tools find flaky tests. This is what each one does, so you can pick. Checked{" "}
        <time dateTime={CHECKED}>{CHECKED}</time>.
      </p>
      <section
        aria-label="Comparison of flaky test tools, scrolls sideways on small screens"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
        tabIndex={0}
        className="relative mt-4 overflow-x-auto rounded-xl border border-line bg-surface"
      >
        <table
          className="w-full min-w-[62rem] border-collapse text-left text-sm"
          data-testid="compare-table"
        >
          <caption className="sr-only">
            Flaky test tools compared by where they run, account needs, use of existing CI history,
            retry awareness across runs, free option and notes. Checked {CHECKED}.
          </caption>
          <thead className="border-b border-line-strong bg-sunken text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Tool
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Where it runs
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Account or upload needed
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Uses your existing CI history
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Retry-aware across runs
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Free option
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Notes
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {TOOLS.map((tool) => (
              <tr key={tool.name} className={tool.self ? "bg-accent-soft" : undefined}>
                <th scope="row" className="px-3 py-3 text-left align-top font-semibold">
                  {tool.name}
                  <span className="block text-xs font-normal text-muted">{tool.kind}</span>
                </th>
                <td className="px-3 py-3 align-top">{tool.runs}</td>
                <PlainCell cell={tool.account} />
                <ResultCell cell={tool.history} />
                <ResultCell cell={tool.retry} />
                <ResultCell cell={tool.free} />
                <td className="px-3 py-3 align-top text-muted">{tool.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="mt-3 text-xs text-muted">
        Key: tick = yes, cross = no, dash = partly or with conditions, question mark = unknown. The
        account column is words only, because needing an account is a trade-off, not a score.
      </p>
      <ol className="mt-2 space-y-1 text-xs text-muted">
        <li>
          {"¹"} Flakiness.io&apos;s pricing page says self-hosting is on all plans; its homepage
          says Growth and Enterprise. Unclear.
        </li>
        <li>
          {"²"} A question mark means we did not verify it. Based on web research, not hands-on
          tests, except Allure (tested on real Kafka reports).
        </li>
      </ol>
      <p className="mt-4 max-w-prose" data-testid="landing-else">
        <span className="font-semibold">When to use something else.</span> Pick Flakiness.io or
        Trunk if you want a hosted dashboard, alerts and quarantine automation for a team. Pick
        flakemap if you prefer a Python CLI in CI. We make no claim to detect better than any of
        them; the difference is zero install, nothing uploaded, and your existing CI history.
      </p>
      <h3 className="mt-5 text-sm font-semibold">Sources</h3>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="compare-sources">
        {SOURCES.map((s) => (
          <li key={s.href} className="min-h-6">
            <a href={s.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {s.label}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: "Is my data uploaded anywhere?",
    a: "No. Reports are read and analysed in your browser, and saved only in this browser (IndexedDB). The one exception is GitHub fetch: your token is sent only to api.github.com and stays in the browser.",
  },
  {
    q: "Which report formats work?",
    a: "JUnit XML from Maven Surefire and Failsafe, Gradle, jest-junit, Vitest, pytest and Playwright's JUnit reporter, plus Cucumber's JUnit output. Playwright's JSON report (--reporter=json) is read too, and shows retries that the JUnit file hides. Cucumber's JSON report (--plugin json: or --format json:) is read too. A JSON report inside a .zip (such as a GitHub Actions artifact) is not read yet: unzip it and drop the file or folder. Other formats are not read yet.",
  },
  {
    q: "Does it work offline?",
    a: "Yes. After the first visit you can install it as an app and analyse reports with no network. GitHub fetch needs a connection.",
  },
  {
    q: "How do I get many runs at once?",
    a: (
      <>
        Fetch GitHub Actions artifacts from the page, or bundle runs on your machine with{" "}
        <code className="font-mono text-[0.95em]">npx flaky-test-detective collect</code> or{" "}
        <code className="font-mono text-[0.95em]">fetch</code>, then drop the bundle here. The CLI
        is not on npm yet: it is built in this repository and the npm release comes later.
      </>
    ),
  },
];

function Faq() {
  return (
    <section aria-labelledby="faq" data-testid="landing-faq">
      <h2 id="faq" className={h2Class}>
        Questions
      </h2>
      <div className="mt-3 divide-y divide-line rounded-xl border border-line bg-surface">
        {FAQ.map((item) => (
          <details key={item.q} className="group px-4">
            <summary className="min-h-11 cursor-pointer py-3 font-medium">{item.q}</summary>
            <p className="pb-3 text-sm text-muted">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Landing() {
  return (
    <div className="mt-14 space-y-12 border-t border-line pt-10" data-testid="landing">
      <WhatIsFlaky />
      <HowItWorks />
      <Compare />
      <Faq />
    </div>
  );
}
