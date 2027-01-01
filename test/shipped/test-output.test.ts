// What `npm test` prints: passes first, then real failures, then one line for
// the tests that wait on a step you haven't done. Each test runs the script on
// a small workshop of its own, so this file needs no key and no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

const testScript = path.resolve(import.meta.dirname, "../../scripts/test.ts");

const imports = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
`;

// The messages a stub and a choice guard fail with, as the act pages' steps
// have them.
const stub = (page: string, step: number) =>
  `Not added yet. Open https://nstaab1.github.io/roll-for-retrieval/${page}.html#step-${step}, step ${step}.`;
const guard = (name: string, page: string, step: number) =>
  `Pick ${name} in src/choices.ts. Open https://nstaab1.github.io/roll-for-retrieval/${page}.html#step-${step}, step ${step}.`;

const passing = (name: string) => `it("${name}", () => {});\n`;
const onStub = (name: string, page: string, step: number) =>
  `it("${name}", () => { throw new Error("${stub(page, step)}"); });\n`;
const onChoice = (choice: string, page: string, step: number) =>
  `it("includes ${choice}", () => assert.ok(null, "${guard(choice, page, step)}"));\n`;

// Writes the files into a temporary repo, each test file with its imports.
function workshop(t: TestContext, files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "test-output-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(
      path.join(root, file),
      file.endsWith(".test.ts") ? imports + content : content,
    );
  }
  return root;
}

// Runs `npm test -- <args>` as npm would. NODE_TEST_CONTEXT would make the
// inner run report to this one instead of printing, and FORCE_COLOR, which
// node:test sets in a terminal, would put colour codes in the output.
function npmTest(root: string, ...args: string[]) {
  const { NODE_TEST_CONTEXT, FORCE_COLOR, ...env } = process.env;
  const result = spawnSync(process.execPath, [testScript, ...args], {
    cwd: root,
    env: { ...env, NO_COLOR: "1" },
    encoding: "utf8",
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const lastLine = (output: string) => output.trimEnd().split("\n").at(-1);

describe("npm test's output", () => {
  it("names each pass, then folds the tests that wait into one line with the next step", (t) => {
    const root = workshop(t, {
      "test/act-2/chunk.test.ts":
        onStub("carries its night", "act-2", 3) +
        onStub("holds whole segments", "act-2", 2),
      "test/act-2/clean.test.ts": `describe("clean", () => {\n${passing("trims the text")}${passing("keeps the times")}});\n`,
    });
    const { status, output } = npmTest(root, "2");
    assert.equal(
      output,
      `clean
  ✔ trims the text
  ✔ keeps the times

2 tests wait on steps you haven't done yet. Next: Act 2, step 2. https://nstaab1.github.io/roll-for-retrieval/act-2.html#step-2
`,
    );
    assert.equal(status, 1, "A run with a waiting test still fails.");
  });

  it("names every choice to pick when the next step is a choice", (t) => {
    const root = workshop(t, {
      "test/act-2/chunk.test.ts":
        onChoice("CHUNK_SIZE", "act-2", 4) +
        onChoice("CHUNK_OVERLAP", "act-2", 4),
      "test/act-3/index.test.ts": onChoice("RETRIEVAL_K", "act-3", 4),
    });
    assert.equal(
      lastLine(npmTest(root).output),
      "3 tests wait on steps you haven't done yet. Next: pick CHUNK_SIZE and CHUNK_OVERLAP. Act 2, step 4. https://nstaab1.github.io/roll-for-retrieval/act-2.html#step-4",
    );
  });

  it("names a last-hour page the way the test command does", (t) => {
    const root = workshop(t, {
      "test/fix-hallucination/gate.test.ts": onStub(
        "stops a poor score",
        "fix-hallucination",
        3,
      ),
    });
    assert.equal(
      lastLine(npmTest(root, "fix-hallucination").output),
      "1 test waits on a step you haven't done yet. Next: fix-hallucination, step 3. https://nstaab1.github.io/roll-for-retrieval/fix-hallucination.html#step-3",
    );
  });

  it("counts passes per folder when no folder is named", (t) => {
    const root = workshop(t, {
      "test/shipped/loader.test.ts":
        passing("reads a night") + passing("reads a document"),
      "test/act-1/transcribe.test.ts": passing("returns text"),
      "test/act-4/ask.test.ts": onStub("answers", "act-4", 3),
      "test/fix-access-leak/ask.test.ts": onStub("filters", "act-3", 3),
      "test/fix-hallucination/ask.test.ts": onStub(
        "refuses",
        "fix-hallucination",
        3,
      ),
    });
    const { status, output } = npmTest(root);
    assert.deepEqual(output.split("\n").toSorted(), [
      "",
      "",
      "3 tests wait on steps you haven't done yet. Next: Act 3, step 3. https://nstaab1.github.io/roll-for-retrieval/act-3.html#step-3",
      "act-1: 1 passed",
      "act-4: 0 passed",
      "fix-access-leak: 0 passed",
      "fix-hallucination: 0 passed",
      "shipped: 2 passed",
    ]);
    assert.equal(status, 1);
  });

  it("prints only the passes, and succeeds, when every test passes", (t) => {
    const root = workshop(t, {
      "test/act-2/clean.test.ts": passing("trims the text"),
    });
    assert.deepEqual(npmTest(root, "2"), {
      status: 0,
      output: "✔ trims the text\n",
    });
  });

  it("shows a real failure's message, diff and line above the waiting line, with no stack", (t) => {
    const root = workshop(t, {
      "src/clean.ts":
        "export const clean = (text: string) => text;\nexport const count = (texts: string[] | null) =>\n  texts!.length;\n",
      "test/act-2/clean.test.ts": `import { clean, count } from "../../src/clean.ts";
describe("clean", () => {
  it("trims the text", () => {
    assert.equal(clean(" Yeah."), "Yeah.", "Each record's text is trimmed.");
  });
  it("counts", () => assert.equal(count(null), 0));
});
${onStub("holds whole segments", "act-2", 2)}${passing("keeps the times")}`,
    });
    const { status, output } = npmTest(root, "2");
    assert.equal(
      output,
      `✔ keeps the times

✖ clean > trims the text
  Each record's text is trimmed.

  ' Yeah.' !== 'Yeah.'
  at test/act-2/clean.test.ts:6:12

✖ clean > counts
  TypeError: Cannot read properties of null (reading 'length')
  at src/clean.ts:3:10

1 test waits on a step you haven't done yet. Next: Act 2, step 2. https://nstaab1.github.io/roll-for-retrieval/act-2.html#step-2
`,
    );
    assert.equal(status, 1);
  });

  it("shows the error in a file that doesn't load", (t) => {
    const root = workshop(t, {
      "src/clean.ts": "export function clean() {\n  const text = ;\n}\n",
      "test/act-2/chunk.test.ts": onStub("holds segments", "act-2", 2),
      "test/act-2/clean.test.ts": `import { clean } from "../../src/clean.ts";\n${passing("trims the text")}`,
    });
    const { status, output } = npmTest(root, "2");
    assert.equal(
      output,
      `
✖ test/act-2/clean.test.ts
  src/clean.ts:2
  export function clean() {
    const text = ;
                 ^
  }

  SyntaxError [ERR_INVALID_TYPESCRIPT_SYNTAX]: Expression expected

1 test waits on a step you haven't done yet. Next: Act 2, step 2. https://nstaab1.github.io/roll-for-retrieval/act-2.html#step-2
`,
    );
    assert.equal(status, 1);
  });

  it("says why a file fails after its tests pass, such as on a missing await", (t) => {
    const root = workshop(t, {
      "test/act-2/clean.test.ts": `it("trims the text", () => {
  setTimeout(() => { throw new TypeError("late"); }, 20);
});
`,
    });
    const { status, output } = npmTest(root, "2");
    assert.match(
      output,
      /^✔ trims the text\n\n✖ test\/act-2\/clean\.test\.ts\n.*"TypeError: late"/,
    );
    assert.equal(status, 1);
  });

  it("shows a thrown value that isn't an error", (t) => {
    const root = workshop(t, {
      "test/act-2/clean.test.ts": `it("trims the text", () => {
  throw { code: 1 };
});
`,
    });
    assert.equal(
      npmTest(root, "2").output,
      "\n✖ trims the text\n  { code: 1 }\n  at test/act-2/clean.test.ts:3\n",
    );
  });

  it("keeps what your own code prints", (t) => {
    const root = workshop(t, {
      "test/act-2/clean.test.ts": `it("trims the text", () => {
  console.log("on stdout");
  console.error("on stderr");
});
`,
    });
    const { output } = npmTest(root, "2");
    assert.match(output, /^on stdout$/m);
    assert.match(output, /^on stderr$/m);
  });

  it("gives way to a reporter you name", (t) => {
    const root = workshop(t, {
      "test/act-2/clean.test.ts":
        passing("trims the text") + onStub("keeps the times", "act-2", 1),
    });
    for (const flags of [["--test-reporter=tap"], ["--test-reporter", "tap"]]) {
      const { output } = npmTest(root, "2", ...flags);
      assert.match(output, /^TAP version 13\n/);
      assert.doesNotMatch(output, /✔|haven't done yet/);
    }
  });
});
