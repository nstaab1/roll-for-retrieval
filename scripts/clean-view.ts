// `npm run clean:view` runs your `clean` from src/clean.ts on Toe Wittine's
// first night and serves the cleaning view, so the codespace opens it in a
// browser. The page puts the night's raw segments beside the records your
// `clean` returned: what it kept, what it changed and what it dropped. Every
// load runs the saved file again, so a refresh shows an edit. It calls no
// model, so it spends nothing.
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { SegmentRecord } from "../src/clean.ts";
import { loadNight, transcriptsRoot, type Night } from "../src/nights.ts";
import type { Segment } from "../src/transcript.ts";
import { serveView, viewPage, viewPort } from "./view.ts";

// The night the view shows: the one with the longest repetition loop.
export const nightId = "toe-wittine-session-1";

// The segment text of the second example: two in a row the loop check can't
// tell from a loop, since the transcript doesn't say who spoke.
const agreement = "Yeah.";

// How many dropped copies of a run of identical drops stay in view before the
// rest fold into one row.
const shownCopies = 3;

// What one record shows beside its segment: its text and visibility as your
// `clean` returned them.
export interface RecordCell {
  text: string;
  visibility: string;
}

// One raw segment, by its place in the night, its start time and its text as
// Whisper wrote it. `record` is the record your `clean` made from it, missing
// when it dropped the segment.
export interface SegmentRow {
  index: number;
  at: string;
  text: string;
  record?: RecordCell;
}

// One row of the page, in night order. A `fold` holds the rest of a long run
// of identical drops, each with its timestamp, for the page to expand. An
// `extra` is a record whose times match no segment.
export type Row =
  | ({ kind: "segment" } & SegmentRow)
  | { kind: "fold"; text: string; rows: SegmentRow[] }
  | { kind: "extra"; at: string; record: RecordCell };

// A place the page can jump to, by the index of the raw segment it starts at.
export interface Example {
  label: string;
  index: number;
}

// Everything the page shows after a run of your `clean`.
export interface CleaningView {
  night: string;
  campaign: string;
  counts: { segmentsIn: number; recordsOut: number; dropped: number };
  examples: Example[];
  rows: Row[];
}

// What the page shows: the view, or what went wrong running your `clean`.
export type CleaningPage = CleaningView | { night: string; error: string };

// The night's segments beside `records`, paired by their start and end times,
// since repeated text alone can't say which copy survived.
export function cleaningView(
  night: Night,
  records: SegmentRecord[],
): CleaningView {
  const byTimes = new Map(
    night.segments.map((segment, index) => [timesOf(segment), index]),
  );
  const paired = new Map<number, RecordCell>();
  const extras: Extra[] = [];
  for (const record of records) {
    const cell = { text: record.text, visibility: record.visibility };
    const index = byTimes.get(`${record.start}-${record.end}`);
    if (index === undefined || paired.has(index)) {
      extras.push({ start: record.start, record: cell });
    } else {
      paired.set(index, cell);
    }
  }
  const segmentRows = night.segments.map((segment, index): SegmentRow => ({
    index,
    at: timeOf(segment.offsets.from),
    text: segment.text,
    ...(paired.has(index) ? { record: paired.get(index) } : {}),
  }));
  return {
    night: night.id,
    campaign: night.campaign,
    counts: {
      segmentsIn: night.segments.length,
      recordsOut: records.length,
      dropped: night.segments.length - paired.size,
    },
    examples: examplesIn(night.segments),
    rows: withExtras(folded(segmentRows), extras, night.segments),
  };
}

const timesOf = (segment: Segment) =>
  `${segment.offsets.from}-${segment.offsets.to}`;

// Milliseconds into the night as "02:46:56.410".
function timeOf(ms: number): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const seconds = Math.floor(ms / 1000);
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}.${pad(ms % 1000, 3)}`;
}

// The rows, with each run of identical drops longer than `shownCopies` + 1
// cut to its first `shownCopies` and a fold holding the rest.
function folded(rows: SegmentRow[]): Row[] {
  const out: Row[] = [];
  let i = 0;
  while (i < rows.length) {
    let end = i + 1;
    if (!rows[i].record) {
      while (
        end < rows.length &&
        !rows[end].record &&
        rows[end].text === rows[i].text
      ) {
        end++;
      }
    }
    const run = rows.slice(i, end);
    const shown = run.length - shownCopies > 1 ? shownCopies : run.length;
    out.push(
      ...run
        .slice(0, shown)
        .map((row) => ({ kind: "segment" as const, ...row })),
    );
    if (shown < run.length) {
      out.push({ kind: "fold", text: rows[i].text, rows: run.slice(shown) });
    }
    i = end;
  }
  return out;
}

// A record whose times match no segment, before it has a place in the rows.
interface Extra {
  start: number;
  record: RecordCell;
}

// `rows` with each extra record after the last segment that starts no later
// than it does, or first when it starts before every segment. One after a
// folded segment follows the fold.
function withExtras(rows: Row[], extras: Extra[], segments: Segment[]): Row[] {
  const following = new Map<number, Row[]>();
  for (const { start, record } of extras) {
    const index = segments.findLastIndex(
      (segment) => segment.offsets.from <= start,
    );
    const extra: Row = { kind: "extra", at: timeOf(start), record };
    following.set(index, [...(following.get(index) ?? []), extra]);
  }
  const after = (index: number) => following.get(index) ?? [];
  return [
    ...after(-1),
    ...rows.flatMap((row) => {
      if (row.kind === "extra") return [row];
      const indexes =
        row.kind === "fold" ? row.rows.map((r) => r.index) : [row.index];
      return [row, ...indexes.flatMap(after)];
    }),
  ];
}

// The longest run of one segment's text in a row, trimmed: the night's worst
// repetition loop, where it starts and how many copies it holds.
export function longestLoop(segments: Segment[]): {
  text: string;
  index: number;
  count: number;
} {
  const texts = segments.map((segment) => segment.text.trim());
  let loop = { text: "", index: 0, count: 0 };
  let start = 0;
  texts.forEach((text, i) => {
    if (i > 0 && text !== texts[i - 1]) start = i;
    if (i - start + 1 > loop.count) {
      loop = { text, index: start, count: i - start + 1 };
    }
  });
  return loop;
}

// The jump buttons' labels, which the Act 2 page tells attendees to click.
export const exampleLabels = {
  loop: (count: number) => `The ${count} repetitions`,
  agreement: "Two people saying yeah?",
};

// The two places the page jumps to, found in the raw segments so they land in
// the same place whatever your `clean` does: the longest repetition loop, and
// the first two segments in a row that say only "Yeah.".
function examplesIn(segments: Segment[]): Example[] {
  const examples: Example[] = [];
  const loop = longestLoop(segments);
  if (loop.count > 1) {
    examples.push({ label: exampleLabels.loop(loop.count), index: loop.index });
  }
  const texts = segments.map((segment) => segment.text.trim());
  const yeah = texts.findIndex(
    (text, i) => text === agreement && texts[i + 1] === agreement,
  );
  if (yeah >= 0) {
    examples.push({ label: exampleLabels.agreement, index: yeah });
  }
  return examples;
}

// Counts imports of src/clean.ts, so each one asks for a URL Node hasn't
// cached and reads the file as it is saved now.
let runs = 0;

// Runs the `clean` saved in `file` on a copy of `night`. The import is fresh
// every time, so it picks up the file as it is now. When the import or the
// run throws, the page says so and shows no records at all.
export async function runClean(
  night: Night,
  file: string,
): Promise<CleaningPage> {
  try {
    const url = `${pathToFileURL(file).href}?run=${Date.now()}-${++runs}`;
    const { clean } = (await import(url)) as { clean?: unknown };
    if (typeof clean !== "function") {
      throw new Error(
        "src/clean.ts has no clean function. It exports `clean(night)`.",
      );
    }
    const records: unknown = clean(structuredClone(night));
    if (!Array.isArray(records)) {
      throw new Error(
        `clean returned ${typeof records}, not a list of records.`,
      );
    }
    return cleaningView(night, records as SegmentRecord[]);
  } catch (error) {
    return {
      night: night.id,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const template = path.join(import.meta.dirname, "clean-view.html");

// The page: the template with one run's data in it.
export function cleaningPage(data: CleaningPage): string {
  return viewPage(template, data);
}

// One line in the terminal for each load of the page.
function report(data: CleaningPage): string {
  if ("error" in data) {
    return `src/clean.ts threw: ${data.error.split("\n")[0]}`;
  }
  const { segmentsIn, recordsOut, dropped } = data.counts;
  return `Ran src/clean.ts: ${segmentsIn} segments in, ${recordsOut} records out, ${dropped} dropped.`;
}

// Serves the cleaning view until Ctrl+C, running src/clean.ts on every load.
async function serveCleaningView(): Promise<void> {
  const file = path.join(transcriptsRoot(), `${nightId}.json`);
  if (!existsSync(file)) {
    throw new Error(
      `No transcript for ${nightId} at ${file}. The prepared transcripts are in transcripts/.`,
    );
  }
  const night = loadNight(file);
  const clean = path.resolve("src/clean.ts");
  const port = await serveView(
    async () => {
      const data = await runClean(night, clean);
      console.log(report(data));
      return cleaningPage(data);
    },
    Number(process.env.CLEAN_PORT ?? viewPort),
  );
  console.log(
    `The cleaning view is at http://localhost:${port}. Press Ctrl+C to stop it.`,
  );
  console.log("Save src/clean.ts, then refresh the page to run it again.");
}

if (import.meta.main) {
  try {
    if (process.argv.length > 2) {
      throw new Error(
        "npm run clean:view takes no arguments. It always shows Toe Wittine's first night.",
      );
    }
    await serveCleaningView();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
