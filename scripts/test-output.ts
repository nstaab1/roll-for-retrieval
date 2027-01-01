// What `npm test` prints, as a node:test reporter: passes first, then real
// failures, then one line for the waiting tests, the ones that fail only
// because their stub or choice isn't filled in yet.
import path from "node:path";
import type { TestEvent } from "node:test/reporters";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { guideSite, stepLink } from "../src/guide.ts";
import { paint } from "./terminal.ts";
import { testFolders } from "./test.ts";

// A test that waits on one step of a guide page: the code to paste there, or
// the choice to make.
interface WaitingTest {
  page: string;
  step: number;
  choice: string | undefined;
}

// What one run has to print after its passes.
interface Ending {
  // The passes so far in the folder that is running, when no folder was named.
  folder: { name: string; passed: number } | undefined;
  // What each test file wrote to stderr, and node:test's notes on it, by its
  // full path.
  asides: Map<string, string>;
  failures: string[];
  waiting: WaitingTest[];
}

const emptyEnding = (): Ending => ({
  folder: undefined,
  asides: new Map(),
  failures: [],
  waiting: [],
});

// The step number sits in the address and again after it, and they must agree.
const waitingMessage = new RegExp(
  `^(?:Not added yet|Pick (?<choice>\\w+) in src/choices\\.ts)\\. Open ${RegExp.escape(guideSite)}(?<page>[\\w-]+)\\.html#step-(?<step>\\d+), step \\k<step>\\.$`,
);

function waitingTest(message: string): WaitingTest | undefined {
  const found = waitingMessage.exec(message)?.groups;
  if (!found) return undefined;
  return { page: found.page, step: Number(found.step), choice: found.choice };
}

// Where a page comes in the workshop. Every page a stub names has a test
// folder of the same name, and the folders are in workshop order.
function pageOrder(page: string): number {
  return (testFolders as readonly string[]).indexOf(page);
}

// The line for the waiting tests: how many, and the first step they wait on.
function waitingLine(waiting: WaitingTest[]): string {
  const [next] = waiting.toSorted(
    (a, b) => pageOrder(a.page) - pageOrder(b.page) || a.step - b.step,
  );
  const choices = new Set(
    waiting
      .filter((test) => test.page === next.page && test.step === next.step)
      .flatMap((test) => test.choice ?? []),
  );
  const count =
    waiting.length === 1
      ? "1 test waits on a step"
      : `${waiting.length} tests wait on steps`;
  const pick =
    choices.size > 0
      ? `pick ${new Intl.ListFormat("en").format(choices)}. `
      : "";
  const page = next.page.replace(/^act-/, "Act ");
  return `${count} you haven't done yet. Next: ${pick}${page}, step ${next.step}. ${stepLink(next.page, next.step)}`;
}

// An error from a test file reaches the reporter as a copy, so this looks for
// a message rather than the class.
const isError = (thrown: unknown): thrown is Error =>
  thrown instanceof Object &&
  "message" in thrown &&
  typeof thrown.message === "string";

const isFrame = (line: string) => /^\s+at /.test(line);

// The first place in a stack that is the attendee's own code, such as
// `src/clean.ts:12:5`.
function ownLine(stack: string): string | undefined {
  for (const line of stack.split("\n").filter(isFrame)) {
    const [, file, position] =
      /(file:\/\/.+|\/.+):(\d+:\d+)\)?$/.exec(line) ?? [];
    if (!file) continue;
    const own = path.relative(
      process.cwd(),
      file.startsWith("file:") ? fileURLToPath(file) : file,
    );
    if (!own.startsWith("..") && !own.includes("node_modules")) {
      return `${own}:${position}`;
    }
  }
  return undefined;
}

// What a test threw: its message, which carries the diff when there is one, and
// the line it came from. `line` is where the test starts, for an error with no
// line of its own, such as a timeout.
function thrownDetails(thrown: unknown, line: string): string[] {
  if (!isError(thrown)) {
    const said = typeof thrown === "string" ? thrown : inspect(thrown);
    return [said, `at ${line}`];
  }
  const { name, message, stack } = thrown;
  const kind = /^(Assertion)?Error$/.test(name) ? "" : `${name}: `;
  // A test that runs a command can quote its stderr, stack and all.
  const said = message
    .split("\n")
    .filter((l) => !(isFrame(l) && l.includes("node:")))
    .join("\n");
  return [`${kind}${said.trim()}`, `at ${ownLine(stack ?? "") ?? line}`];
}

// Why a test file failed outside its tests, from its asides. Node's own source
// line, stack and version go, and paths are relative to the repo.
function stoppedDetails(aside: string): string[] {
  const lines = aside
    .replace(/^node:\S+:\d+\n.*\n\s*\^+\n/m, "")
    .replaceAll(/(file:\/\/)?(\/[^\s'":]+)/g, (whole, _, file) => {
      const own = path.relative(process.cwd(), file);
      return own.startsWith("..") ? whole : own;
    })
    .split("\n")
    .filter((l) => !/^Node\.js v/.test(l));
  const firstFrame = lines.findIndex(isFrame);
  const said = lines
    .slice(0, firstFrame < 0 ? undefined : firstFrame)
    .join("\n")
    .trim();
  const line = ownLine(aside);
  return [
    said || "This file stopped before its tests finished.",
    ...(line ? [`at ${line}`] : []),
  ];
}

function addAside({ asides }: Ending, file: string, text: string): void {
  const full = path.resolve(file);
  asides.set(full, (asides.get(full) ?? "") + text);
}

const indent = (text: string) => text.replaceAll(/^(?=.)/gm, "  ");

function folderLine({ folder }: Ending): string {
  return folder ? `${folder.name}: ${folder.passed} passed\n` : "";
}

function endingText(ending: Ending): string {
  const parts = [
    ...ending.asides.values(),
    ...ending.failures,
    ...(ending.waiting.length > 0 ? [waitingLine(ending.waiting)] : []),
  ];
  return (
    folderLine(ending) + parts.map((part) => `\n${part.trimEnd()}\n`).join("")
  );
}

export default async function* testOutput(
  source: AsyncIterable<TestEvent>,
): AsyncGenerator<string> {
  const namesPasses = Boolean(process.env.TEST_FOLDER);
  let ending = emptyEnding();
  // The suites around the running test, then the test, outermost first.
  let names: string[] = [];
  let heading = "";

  for await (const event of source) {
    // With --watch the run never ends, so its ending prints here.
    if (event.type === "test:watch:drained") {
      yield endingText(ending);
      ending = emptyEnding();
    }
    if (event.type === "test:stdout") yield event.data.message;
    if (event.type === "test:stderr") {
      addAside(ending, event.data.file, event.data.message);
    }
    // The totals at the end of a run are diagnostics too, with no file.
    if (event.type === "test:diagnostic" && event.data.file) {
      addAside(ending, event.data.file, `${event.data.message}\n`);
    }
    if (event.type === "test:start") {
      names = [...names.slice(0, event.data.nesting), event.data.name];
    }
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;

    const { data } = event;
    const file = path.relative(process.cwd(), data.file ?? "");
    const folder = file.split(path.sep)[1];
    if (!namesPasses && folder !== ending.folder?.name) {
      yield folderLine(ending);
      ending.folder = { name: folder, passed: 0 };
    }
    if (data.skip || data.todo) continue;

    if (event.type === "test:pass") {
      if (data.details.type === "suite") continue;
      if (ending.folder) {
        ending.folder.passed++;
        continue;
      }
      const suites = names.slice(0, data.nesting).join(" > ");
      if (suites !== heading) yield `${suites}\n`;
      heading = suites;
      yield `${suites && "  "}${paint("green", "✔")} ${data.name}\n`;
      continue;
    }

    const { cause, failureType } = event.data.details.error as Error & {
      failureType?: string;
    };
    // These only report another test's failure.
    if (/^(subtestsFailed|cancelledByParent)$/.test(failureType ?? "")) {
      continue;
    }
    const waits = isError(cause) && waitingTest(cause.message);
    if (waits) {
      ending.waiting.push(waits);
      continue;
    }
    let details = thrownDetails(cause, `${file}:${data.line}`);
    // A file that fails outside its tests, such as one that doesn't load,
    // reports only this. Its asides say why.
    if (cause === "test failed") {
      const full = path.resolve(file);
      details = stoppedDetails(ending.asides.get(full) ?? "");
      ending.asides.delete(full);
    }
    const title = names.slice(0, data.nesting + 1).join(" > ");
    ending.failures.push(
      [`${paint("red", "✖")} ${title}`, ...details.map(indent)].join("\n"),
    );
  }

  yield endingText(ending);
}
