import { describe, expect, it } from "vitest";
import { errorKind, errorSignature, failureExample, KIND_RULES, stripAnsi } from "../src/index";

const sig = (message?: string, stack?: string, producer?: Parameters<typeof errorSignature>[2]) =>
  errorSignature(message, stack, producer);

describe("errorSignature: volatile parts become placeholders", () => {
  it("returns undefined when there is nothing to read", () => {
    expect(sig()).toBeUndefined();
    expect(sig("", "")).toBeUndefined();
    expect(sig("   \n\n ", "  at x.y(Z.java:1)")).toBeUndefined();
  });

  it("numbers, durations and decimals", () => {
    expect(sig("Timeout 5000ms exceeded")).toBe("Timeout <N>ms exceeded");
    expect(sig("Timeout 1000ms exceeded")).toBe(sig("Timeout 5000ms exceeded"));
    expect(sig("Expected 3 but got 2.5")).toBe("Expected <N> but got <N>");
  });

  it("keeps digits inside identifiers (utf8, h2, x64)", () => {
    expect(sig("bad utf8 in h2 on x64")).toBe("bad utf8 in h2 on x64");
  });

  it("UUIDs, hex ids, addresses", () => {
    const a = sig(
      "Trace ID: 1a5458a9-d806-44cd-bbf4-89f91c3f3800 session 2c79cd43446943e78c9de1f9ee57d628",
    );
    const b = sig(
      "Trace ID: f3128ae0-a91d-40de-95c2-bc8e138618c3 session 61bbb9959b3749fb994a913ec6ebecb3",
    );
    expect(a).toBe("Trace ID: <UUID> session <HEX>");
    expect(b).toBe(a);
    expect(sig("object at 0x000002972C002200")).toBe("object at <ADDR>");
  });

  it("ISO dates and times", () => {
    expect(sig("failed at 2026-11-01T10:20:30.123Z")).toBe("failed at <DATE>");
    expect(sig("Timestamp: 2026-11-02 05:06:07+01:00")).toBe("Timestamp: <DATE>");
    expect(sig("took until 12:34:56.789")).toBe("took until <TIME>");
  });

  it("ports and IPs", () => {
    expect(sig("connect ECONNREFUSED 127.0.0.1:3000")).toBe("connect ECONNREFUSED <IP>:<PORT>");
    expect(sig("GET http://localhost:8080/api failed")).toBe(
      "GET http://localhost:<PORT>/api failed",
    );
    expect(sig("listening on port 4567")).toBe("listening on port <PORT>");
  });

  it("URL query strings and fragments", () => {
    expect(sig("GET https://api.example.com/users?id=7&token=abc failed")).toBe(
      "GET https://api.example.com/users?<QUERY> failed",
    );
    expect(sig("open https://x.io/a#section-9 failed")).toBe("open https://x.io/a?<QUERY> failed");
  });

  it("temp and absolute paths (Windows and POSIX)", () => {
    expect(
      sig(
        String.raw`robocopy D:\a\proj\src C:\Users\u\AppData\Local\Temp\pytest-of-x\pytest-0\t1 /E`,
      ),
    ).toBe("robocopy <PATH> <PATH> /E");
    expect(sig("cannot open /tmp/pytest-of-runner/pytest-3/test_a0/data.json")).toBe(
      "cannot open <PATH>",
    );
    expect(sig("ratio 1/2 and and/or")).toBe("ratio <N>/<N> and and/or");
  });

  it("keeps a 4xx/5xx status when it is named, drops other numbers", () => {
    expect(sig("Expected: 200\nReceived: 429")).toBe("Expected: <N>\nReceived: 429");
    expect(sig("Expected: 200\nReceived: 401")).toBe("Expected: <N>\nReceived: 401");
    expect(sig("Expected: 200\nReceived: 99")).toBe("Expected: <N>\nReceived: <N>");
    expect(sig("Request failed with status code 503")).toBe("Request failed with status code 503");
    expect(sig("Request failed with status code 503")).not.toBe(
      sig("Request failed with status code 429"),
    );
  });

  it("collapses lists of thread names", () => {
    const a = sig("Thread leak detected: main/pool-2-thread-2, main/pool-2-thread-1 ==> x");
    const b = sig("Thread leak detected: <terminated>/pool-9-thread-4 ==> x");
    expect(a).toBe("Thread leak detected: <THREAD> ==> x");
    expect(b).toBe(a);
  });

  it("two failures that differ only in volatile parts share a signature; different text does not", () => {
    const one = sig(
      "Timeout 30000ms at 2026-01-02T03:04:05Z for https://a.io/x?y=1 on 127.0.0.1:9000",
    );
    const two = sig(
      "Timeout 120ms at 2027-05-06T07:08:09Z for https://a.io/x?y=2 on 10.0.0.2:5432",
    );
    expect(one).toBe(two);
    expect(sig("expected 1 to equal 2")).not.toBe(sig("expected 1 to be truthy"));
  });
});

describe("errorSignature: statuses and ids", () => {
  it("Error: <status> headlines keep the status", () => {
    expect(sig("Error: 404 not found")).toBe("404 not found");
    expect(sig("Error: 404 not found")).not.toBe(sig("Error: 500 boom"));
    expect(sig("Error: 404 not found for user 17")).toBe(sig("Error: 404 not found for user 99"));
  });

  it("JUnit expected:<..> but was:<..> keeps 4xx/5xx and has single brackets", () => {
    expect(sig("expected:<200> but was:<404>")).toBe("expected:<N> but was:<404>");
    expect(sig("expected:<200> but was:<404>")).not.toBe(sig("expected:<200> but was:<500>"));
    expect(sig("expected:<200> but was:<404>")).toBe(sig("expected:<201> but was:<404>"));
    expect(sig("expected:<1> but was:<2>")).toBe("expected:<N> but was:<N>");
  });

  it("mixed letter-digit ids share a signature", () => {
    expect(sig("Request id abc123xyz failed")).toBe("Request id <ID> failed");
    expect(sig("Request id abc123xyz failed")).toBe(sig("Request id q9f8e7d6 failed"));
    expect(sig("session QRST1234UV gone")).toBe("session <ID> gone");
  });

  it("does not eat plain words, class names, method names or file names", () => {
    const text =
      "Http2ClientHandler failed in testcase1.xml, useCase2Handler and com.acme.Base64Codec.decode utf8mb4 password";
    expect(sig(text)).toBe(
      "Http2ClientHandler failed in testcase1.xml, useCase2Handler and com.acme.Base64Codec.decode utf8mb4 password",
    );
    expect(sig("at see/abc123xyz.json and pass_abc123xyz1")).toBe(
      "at see/abc123xyz.json and pass_abc123xyz1",
    );
  });

  it("frames are not touched by the id rule", () => {
    expect(sig(undefined, "Error: x\n    at base64encode1 (/a/b/c.js:1:2)")).toContain(
      "at base64encode1",
    );
  });
});

describe("errorSignature: dialects", () => {
  it("strips ANSI codes (jest)", () => {
    const colored =
      "\u001b[31mexpect(\u001b[39m\u001b[31mreceived\u001b[39m).toBe(expected)\u001b[0m";
    expect(stripAnsi(colored)).toBe("expect(received).toBe(expected)");
    expect(sig(colored)).toBe("expect(received).toBe(expected)");
    expect(sig(colored)).toBe(sig("expect(received).toBe(expected)"));
  });

  it("Java: first line plus top 3 non-framework frames, framework frames and line numbers dropped", () => {
    const stack = [
      "org.opentest4j.AssertionFailedError: expected: <1> but was: <2>",
      "\tat org.junit.jupiter.api.AssertionFailureBuilder.build(AssertionFailureBuilder.java:151)",
      "\tat org.junit.jupiter.api.AssertEquals.assertEquals(AssertEquals.java:145)",
      "\tat com.acme.Foo.check(Foo.java:42)",
      "\tat java.base/jdk.internal.reflect.DirectMethodHandleAccessor.invoke(DirectMethodHandleAccessor.java:103)",
      "\tat com.acme.Bar.run(Bar.java:7)",
      "\tat com.acme.Baz.run$lambda$3(Baz.java:9)",
      "\tat com.acme.Deep.run(Deep.java:1)",
      "\tat org.gradle.api.internal.tasks.testing.worker.TestWorker.run(TestWorker.java:1)",
    ].join("\n");
    expect(sig(undefined, stack)).toBe(
      [
        "org.opentest4j.AssertionFailedError: expected: <N> but was: <N>",
        "  at com.acme.Foo.check(Foo.java)",
        "  at com.acme.Bar.run(Bar.java)",
        "  at com.acme.Baz.run$lambda$<N>(Baz.java)",
      ].join("\n"),
    );
    // a different line number in the same frame is the same failure
    expect(sig(undefined, stack.replace("Foo.java:42", "Foo.java:99"))).toBe(sig(undefined, stack));
  });

  it("Java: the last 'Caused by:' line is part of the signature", () => {
    const stack = [
      "java.lang.IllegalStateException: wrapper",
      "\tat com.acme.A.a(A.java:1)",
      "Caused by: java.net.SocketTimeoutException: Read timed out after 30000 ms",
      "\tat java.base/java.net.Socket.read(Socket.java:1)",
      "\t... 12 more",
    ].join("\n");
    const signature = sig(undefined, stack);
    expect(signature).toContain(
      "Caused by: java.net.SocketTimeoutException: Read timed out after <N> ms",
    );
    expect(signature).toContain("at com.acme.A.a(A.java)");
    expect(sig(undefined, stack.replace("30000", "5"))).toBe(signature);
  });

  it("Selenium: session ids and driver build info do not split a signature", () => {
    const make = (session: string, port: number) =>
      `org.openqa.selenium.TimeoutException: Expected condition failed: waiting for visibility (tried for 15 seconds)\nBuild info: version: '4.52.0'\nSession ID: ${session}\nat http://localhost:${port}/session\n\tat com.acme.Page.click(Page.java:20)`;
    expect(sig(undefined, make("2c79cd43446943e78c9de1f9ee57d628", 9515))).toBe(
      sig(undefined, make("61bbb9959b3749fb994a913ec6ebecb3", 9999)),
    );
  });

  it("Cucumber: the Gherkin step frame is not a frame", () => {
    const stack =
      "org.opentest4j.AssertionFailedError: nope\n\tat com.acme.Steps.step(Steps.java:3)\n\tat ✽.the admin is logged in(classpath:features/admin.feature:11)";
    expect(sig(undefined, stack)).toBe(
      "org.opentest4j.AssertionFailedError: nope\n  at com.acme.Steps.step(Steps.java)",
    );
  });

  it("JS/jest: node_modules and node:internal frames skipped, paths shortened, line:col dropped", () => {
    const stack = [
      "Error: expect(element).not.toBeInTheDocument()",
      "",
      "    at expectNoWarnings (/home/runner/work/repo/repo/src/__tests__/board.test.tsx:2032:78)",
      "    at Object.<anonymous> (/home/runner/work/repo/repo/node_modules/jest-circus/build/run.js:10:5)",
      "    at node:internal/process/task_queues:95:5",
      "    at /home/runner/work/repo/repo/src/__tests__/board.test.tsx:2039:5",
    ].join("\n");
    expect(sig(undefined, stack)).toBe(
      "expect(element).not.toBeInTheDocument()\n  at expectNoWarnings (__tests__/board.test.tsx)\n  at __tests__/board.test.tsx",
    );
    expect(sig(undefined, stack.replaceAll("/home/runner/work/repo/repo", "C:\\work\\x"))).toBe(
      sig(undefined, stack),
    );
  });

  it("Playwright: header and code frame skipped; Locator and Received kept; ANSI ignored", () => {
    const stack = [
      "[chromium] › planted\\flaky.spec.ts:9:3 › Planted › race ───",
      "",
      "    \u001b[31mError: \u001b[39mexpect(locator).toBeVisible() failed",
      "",
      "    Locator:  getByRole('button', { name: 'Go' })",
      "    Expected: visible",
      "    Received: hidden",
      "    Timeout:  1000ms",
      "",
      "      12 |   await page.evaluate(...)",
      "    > 13 |   await expect(page.locator('#go')).toBeVisible({ timeout: 1000 });",
      "         |                                     ^",
      "        at C:\\work\\pw\\tests\\planted\\flaky.spec.ts:13:42",
    ].join("\n");
    expect(sig("expect(locator).toBeVisible() failed", stack)).toBe(
      "expect(locator).toBeVisible() failed\nLocator: getByRole('button', { name: 'Go' })\nReceived: hidden\n  at planted/flaky.spec.ts",
    );
    expect(sig(undefined, stack)?.split("\n")[0]).toBe("expect(locator).toBeVisible() failed");
  });

  it("pytest: E-lines, setup errors, innermost three frames, in order", () => {
    const stack = [
      "tmp_path = WindowsPath('C:/Users/user/AppData/Local/Temp/pytest-of-x/pytest-0/popen-gw1/test_a0')",
      "",
      "    def sushi_context(copy_to_temp_path):",
      ">       sushi_dir = copy_to_temp_path(PATH)[0]",
      "",
      "tests\\integrations\\jupyter\\test_magics.py:57: ",
      "_ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _",
      "",
      "tests\\a.py:1: ",
      "tests\\b.py:2: ",
      "/usr/lib/python3.11/site-packages/_pytest/runner.py:3: ",
      "tests\\c.py:4: ",
      "E   AssertionError: assert 1 == 2",
    ].join("\n");
    expect(sig(undefined, stack, "pytest")).toBe(
      "AssertionError: assert <N> == <N>\n  at tests/a.py\n  at tests/b.py\n  at tests/c.py",
    );
  });

  it("pytest: the message line wins and setup failures with different temp dirs match", () => {
    const make = (dir: string, hash: string) =>
      `failed on setup with "Exception: robocopy command: 'robocopy D:\\a\\x\\sushi C:\\Users\\u\\AppData\\Local\\Temp\\pytest-of-r\\${dir}\\${hash} /E' failed with exit code: 9"`;
    expect(sig(make("test_format0", "2c79cd43446943e78c9de1f9ee57d628"))).toBe(
      sig(make("test_dag0", "61bbb9959b3749fb994a913ec6ebecb3")),
    );
  });

  it("Python traceback: the exception line is the headline, innermost frames last", () => {
    const stack = [
      "Traceback (most recent call last):",
      '  File "/app/tests/test_a.py", line 10, in test_a',
      "    run()",
      '  File "/app/src/lib.py", line 5, in run',
      "    raise ValueError(bad)",
      "ValueError: bad value 42",
    ].join("\n");
    expect(sig(undefined, stack)).toBe(
      "ValueError: bad value <N>\n  at tests/test_a.py in test_a\n  at src/lib.py in run",
    );
  });

  it("Azure AD text: trace and correlation ids do not split a signature", () => {
    const make = (a: string, b: string, ts: string) =>
      `invalid_request: AADSTS900023: Specified tenant identifier 'none' is invalid. Trace ID: ${a} Correlation ID: ${b} Timestamp: ${ts}`;
    expect(
      sig(
        make(
          "1a5458a9-d806-44cd-bbf4-89f91c3f3800",
          "f3128ae0-a91d-40de-95c2-bc8e138618c3",
          "2026-11-01 10:00:00Z",
        ),
      ),
    ).toBe(
      sig(
        make(
          "aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb",
          "cccccccc-4444-5555-6666-dddddddddddd",
          "2027-01-02 03:04:05Z",
        ),
      ),
    );
  });

  it("is deterministic and does not depend on the producer hint for the same text", () => {
    const text = "Error: boom 5\n    at a (b.js:1:2)";
    expect(sig(text)).toBe(sig(text));
    expect(sig(undefined, text, "jest-junit")).toBe(sig(undefined, text));
  });
});

describe("errorSignature: input limits and ReDoS", () => {
  const adversarial: [string, string][] = [
    ["a", "a".repeat(200_000)],
    ["digits", "1".repeat(200_000)],
    ["hex run", "a1".repeat(100_000)],
    ["dots", "1.".repeat(100_000)],
    ["dashes", "a-".repeat(100_000)],
    ["urls", "http://".repeat(30_000)],
    ["slashes", "/a".repeat(100_000)],
    ["drive paths", "C:\\".repeat(60_000)],
    ["lines", "x\n".repeat(100_000)],
    ["at lines", "at (((((\n".repeat(25_000)],
    ["escapes", "\u001b[".repeat(100_000)],
    ["colons", ":1".repeat(100_000)],
    ["thread slashes", "a/thread-".repeat(25_000)],
    ["quotes", 'File "'.repeat(40_000)],
  ];
  for (const [name, input] of adversarial) {
    it(`${name}: 200k chars in under 1 s (quadratic would take many seconds)`, () => {
      for (const args of [[input], [undefined, input], [input, input]] as const) {
        const start = performance.now();
        errorSignature(args[0], args[1]);
        errorKind(input);
        expect(performance.now() - start).toBeLessThan(1000);
      }
    });
  }

  it("only reads the first 64 KB", () => {
    const head = "Error: same\n";
    expect(sig(`${head + "x".repeat(70_000)}TAIL-A`)).toBe(
      sig(`${head + "x".repeat(70_000)}TAIL-B`),
    );
  });

  it("caps the headline length", () => {
    expect((sig("word ".repeat(500)) ?? "").length).toBeLessThanOrEqual(200);
  });
});

describe("errorKind", () => {
  it("lists the rules in documented order", () => {
    expect(KIND_RULES.map((rule) => rule.kind)).toEqual([
      "timeout",
      "locator",
      "network",
      "assertion",
    ]);
  });

  it.each([
    ["Timeout 5000ms exceeded", "timeout"],
    ["Timeout:  1000ms", "timeout"],
    ["org.openqa.selenium.TimeoutException: Expected condition failed", "timeout"],
    ["Read timed out", "timeout"],
    ["deadline exceeded", "timeout"],
    ["locator.click: strict mode violation", "locator"],
    ["org.openqa.selenium.NoSuchElementException: no such element", "locator"],
    ["Unable to locate element: #x", "locator"],
    ["StaleElementReferenceException", "locator"],
    ["connect ECONNREFUSED 127.0.0.1:3000", "network"],
    ["getaddrinfo ENOTFOUND api.example.com", "network"],
    ["read ECONNRESET", "network"],
    ["ETIMEDOUT while connecting", "network"],
    ["socket hang up", "network"],
    ["Connection reset by peer", "network"],
    ["Request failed with status code 429", "network"],
    ["Expected: 200\nReceived: 429", "network"],
    ["HTTP 503 Service Unavailable", "network"],
    ["status code: 502", "network"],
    ["java.lang.AssertionError: boom", "assertion"],
    ["AssertionError: assert 1 == 2", "assertion"],
    ["expect(received).toBe(expected)", "assertion"],
    ["Expected: 3\nReceived: 2", "assertion"],
    ["org.opentest4j.AssertionFailedError: x", "assertion"],
    ["Suite [Runner] did not discover any tests", "other"],
    ["Database Error invalid_request", "other"],
    ["", "other"],
  ] as const)("%j -> %s", (text, kind) => {
    expect(errorKind(text)).toBe(kind);
  });

  it("order is intentional: surprising first matches are pinned", () => {
    expect(errorKind("AssertionError: element not visible")).toBe("locator");
    expect(errorKind("the call did not time out")).toBe("timeout");
    expect(errorKind("expected 503 status")).toBe("assertion");
  });

  it("first match wins: timeout beats locator, locator beats network, network beats assertion", () => {
    expect(errorKind("TimeoutException: no such element NoSuchElementException")).toBe("timeout");
    expect(errorKind("locator failed ECONNRESET")).toBe("locator");
    expect(errorKind("AssertionError: got 429")).toBe("network");
    expect(errorKind("expected 3, Received: 2")).toBe("assertion");
  });
});

describe("failureExample", () => {
  it("is the original message, trimmed and without ANSI", () => {
    expect(failureExample("  \u001b[31mboom 123\u001b[0m \n")).toBe("boom 123");
  });
  it("adds the stack's next meaningful lines that the message lacks, without frames", () => {
    const stack = [
      "Error: expect(received).toBe(expected) // Object.is equality",
      "",
      "Expected: 200",
      "Received: 429",
      "    at /work/tests/api.spec.ts:12:5",
    ].join("\n");
    expect(
      failureExample("Error: expect(received).toBe(expected) // Object.is equality", stack),
    ).toBe(
      "Error: expect(received).toBe(expected) // Object.is equality\nExpected: 200\nReceived: 429",
    );
  });
  it("falls back to the first readable stack lines, and caps its length", () => {
    expect(failureExample(undefined, "Error: bad\n\tat a.b(C.java:1)\nmore")).toBe(
      "Error: bad\nmore",
    );
    expect(failureExample("x".repeat(5000)).length).toBe(1000);
  });
});
