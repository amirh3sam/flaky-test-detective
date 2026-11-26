# jest-junit fixtures: vsts-extension-retrospectives

- **Source:** https://github.com/microsoft/vsts-extension-retrospectives (MIT), the Jest run in its CI workflow. Artifact `Upload jest test results` holds one file, `jest-junit.xml`. Downloaded 2026-11-25 with `gh api repos/.../actions/artifacts/<id>/zip`.
- **License:** MIT project; the reports are test output only. Cleaned with the shared script (see `../README.md`); no case, name, time or failure was edited.
- **Producer:** `jest-junit` (version not recorded in the file). Root `<testsuites name="jest tests">`.
- **Layout:** `vsts-retrospectives/runNN-<runId>/jest-junit.xml`. **run01 = newest, run06 = oldest.** The six runs come from different branches and commits; they are not reruns of one commit.

| Run | Run ID | Commit | Branch | Date (UTC) | Cases | Failures |
|---|---|---|---|---|---|---|
| run01 | 44177674575 | `2b95f4a1041d` | `dependabot/npm_and_yarn/src/npm_and_yarn-3ddf6342ec` | 2026-11-17 | 2727 | 0 |
| run02 | 43707104918 | `89805c669903` | `dependabot/npm_and_yarn/src/tailwindcss-4.3.5` | 2026-11-15 | 2727 | 0 |
| run03 | 42474104674 | `c392df12bd37` | `dependabot/npm_and_yarn/src/rimraf-6.1.4` | 2026-11-08 | 2727 | 0 |
| run04 | 41958544582 | `4ce80c9821ec` | `polatengin/fix-frontend-tests` | 2026-11-05 | 2727 | 0 |
| run05 | 41957347115 | `f4dcb3e865fc` | `polatengin/notify-participants-on-move-everyone` | 2026-11-05 | 2727 | 2 |
| run06 | 41569879856 | `19c9c08d62e3` | `polatengin/toast-notification-layout` | 2026-11-03 | 2721 | 0 |

The run ID and commit are only in this README, not in the XML.

- **Fail then pass:** run05 has 2 `<failure>` in `FeedbackBoardContainer - Live sync polling` (`never shows legacy live-sync warnings on Azure DevOps Services|Server, including polling failures and recovery`). Run04, minutes later on a branch named `fix-frontend-tests`, passes them, and so do the later runs. This is a real fail then pass across runs, but probably a fix and not a proven flake: the commits differ.
- **Dialect:**
  - `<testsuite name>` is the **test file path** (`components/__tests__/feedbackItem.test.tsx`), with `errors`, `failures`, `skipped`, `timestamp`, `time`, `tests` attributes. 74 suites per run. No `file` attribute, no `<properties>`.
  - `<testcase classname>` is the **describe path** joined with ` › ` (`Feedback Item › Group feedback items`); `name` is the test title. A top-level test has classname = its describe name. A double space can occur (`Feedback Column  › Focus edge cases`).
  - So `classname` + `name` does not include the file. The suite name is needed for a test ID.
  - **The same classname + name can appear twice in one file with no retry** (6 pairs in every run, for example `FeedbackItem additional coverage (merged)::Escape key closes delete item confirmation dialog`). These are duplicate test titles, not reruns. An adapter must not merge them.
  - `<failure>` has no `message` or `type` attribute; the text (message and stack, with `/home/runner/...` paths) is the element body. `time` is in seconds with up to 3 decimals.
  - No `<skipped>`, `<system-out>` or `<system-err>` in these runs. Titles use XML entities (`&quot;`, `&gt;`).
- **Kept as is:** the example address `jane@contoso.com` appears in test names. It is Microsoft's reserved example domain, not a person.
- **Size:** about 430 KB per run (2727 cases). Nothing was trimmed, because the guard test counts every case.
