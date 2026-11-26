import { describe, expect, it } from "vitest";
import {
  adaptReport,
  clusterFailures,
  durationStats,
  type MergeResult,
  markdownReport,
  mergeRuns,
  parseJunit,
  QuarantineSchema,
  quarantineList,
  runMetaFromFiles,
  scoreTests,
} from "../src/index";
import { fixtureRuns } from "./helpers";

function report(set: string) {
  const inputs = fixtureRuns(set).map((files) => {
    const parsed = files.map((f) => ({
      name: f.name,
      report: adaptReport(parseJunit(f.xml, { fileName: f.name })),
    }));
    return { meta: runMetaFromFiles(parsed), files: parsed.map((p) => p.report) };
  });
  const merge: MergeResult = mergeRuns(inputs);
  const stats = scoreTests(merge);
  const clusters = clusterFailures(merge).clusters;
  const durations = durationStats(merge, stats);
  return { merge, stats, clusters, durations };
}

describe("export on real fixtures", () => {
  for (const set of ["playwright/template-retries", "pytest/dbt-databricks-sql-endpoint"]) {
    describe(set, () => {
      const input = report(set);

      it("Markdown report snapshot (topN 5)", () => {
        expect(markdownReport(input, { topN: 5, title: set })).toMatchSnapshot();
      });

      it("is stable, has no HTML outside code spans and consistent tables", () => {
        const md = markdownReport(input, { topN: 5 });
        expect(markdownReport(input, { topN: 5 })).toBe(md);
        expect(md.replace(/(`+) [\s\S]*? \1(?!`)/g, "")).not.toMatch(/[<>]/);
        let width = 0;
        for (const line of md.split("\n")) {
          if (!line.startsWith("|")) width = 0;
          else {
            const cells = line.split("|").length;
            if (width === 0) width = cells;
            expect(cells).toBe(width);
          }
        }
      });

      it("quarantine json parses and matches the text", () => {
        const { text, json } = quarantineList(input.stats, { tests: input.merge.tests });
        const parsed = QuarantineSchema.parse(JSON.parse(json));
        expect(parsed.tests.length).toBeGreaterThan(0);
        expect(`${parsed.tests.map((t) => t.id).join("\n")}\n`).toBe(text);
      });
    });
  }
});
