// Runs `npm run transcribe` as a child process from a scratch folder with its
// own cost log, for the argument tests and the local transcription tests.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";

const script = path.resolve(import.meta.dirname, "../scripts/transcribe.ts");

// A folder removed when the test ends.
export function scratch(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), "transcribe-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Runs the command in `dir`, logging to `dir`/cost-log.jsonl. `env` adds to
// the test's own environment.
export function transcribe(
  dir: string,
  args: string[],
  env: Record<string, string> = {},
) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    env: {
      ...process.env,
      COST_LOG: path.join(dir, "cost-log.jsonl"),
      ...env,
    },
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}
