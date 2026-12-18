// The cleaning view puts a night's raw segments beside the records a `clean`
// returned for it. These tests hand the view records written out by hand, or
// run the command on a `clean` the test writes, so they work on the starter.
// They need no model, no key and no network beyond localhost.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import {
  cleaningView,
  nightId,
  type CleaningPage,
  type CleaningView,
  type Row,
} from "../../scripts/clean-view.ts";
import type { SegmentRecord } from "../../src/clean.ts";
import type { Night } from "../../src/nights.ts";
import type { Segment } from "../../src/transcript.ts";

const repo = path.resolve(import.meta.dirname, "../..");
const script = path.join(repo, "scripts/clean-view.ts");

// A segment as whisper.cpp writes it, with its leading space, starting
// `index` seconds into the night.
function segment(index: number, text: string): Segment {
  const stamp = (ms: number) =>
    new Date(ms).toISOString().slice(11, 23).replace(".", ",");
  const from = index * 1000;
  const to = from + 1000;
  return {
    timestamps: { from: stamp(from), to: stamp(to) },
    offsets: { from, to },
    text: ` ${text}`,
  };
}

function nightOf(...texts: string[]): Night {
  return {
    id: "windmill-night",
    campaign: "barovia",
    meta: {
      campaign: "barovia",
      source: "windmill-night.mp3",
      model: "large-v3-turbo",
      audioSeconds: texts.length,
      wallSeconds: 1,
      segments: texts.length,
      transcribedAt: "2026-10-11T15:39:00.000Z",
    },
    segments: texts.map((text, index) => segment(index, text)),
  };
}

// The record for one segment, with whatever text and visibility the test
// says a `clean` gave it.
function recordOf(
  night: Night,
  index: number,
  text = night.segments[index].text.trim(),
  visibility = "barovia/party",
): SegmentRecord {
  const { from, to } = night.segments[index].offsets;
  return {
    night: night.id,
    start: from,
    end: to,
    campaign: night.campaign,
    visibility,
    text,
  };
}

// Every segment row, unfolded, in night order.
function segmentRows(rows: Row[]) {
  return rows.flatMap((row) =>
    row.kind === "segment" ? [row] : row.kind === "fold" ? row.rows : [],
  );
}

describe("cleaningView", () => {
  it("counts segments in, records out and segments dropped from the run", () => {
    const night = nightOf("Freya runs.", "Freya runs.", "The windmill burns.");

    const view = cleaningView(night, [recordOf(night, 0), recordOf(night, 2)]);

    assert.deepEqual(
      view.counts,
      { segmentsIn: 3, recordsOut: 2, dropped: 1 },
      "Three segments went in, two records came out, so one segment was dropped.",
    );
  });

  it("pairs each record with its segment by its times, so it can tell which copy of repeated text survived", () => {
    const night = nightOf("Yeah.", "Yeah.", "Roll it.");

    const view = cleaningView(night, [recordOf(night, 1), recordOf(night, 2)]);

    const rows = segmentRows(view.rows);
    assert.equal(rows[0].record, undefined, "The first Yeah. was dropped.");
    assert.equal(rows[1].record?.text, "Yeah.", "The second Yeah. was kept.");
  });

  it("shows each segment's raw text, leading space included, beside its record's text and visibility", () => {
    const night = nightOf("The windmill burns.");

    const view = cleaningView(night, [
      recordOf(night, 0, " The windmill burns.", "barovia/dm"),
    ]);

    assert.deepEqual(
      view.rows,
      [
        {
          kind: "segment",
          index: 0,
          at: "00:00:00.000",
          text: " The windmill burns.",
          record: { text: " The windmill burns.", visibility: "barovia/dm" },
        },
      ],
      "The row shows both texts as they are, and the visibility clean gave.",
    );
  });

  it("shows a few copies of a long run of identical drops, then folds the rest with every timestamp kept", () => {
    const night = nightOf("Roll it.", ...Array(10).fill("Over-packed."), "Go.");
    const kept = [0, 1, 11].map((index) => recordOf(night, index));

    const view = cleaningView(night, kept);

    const shown = view.rows.filter((row) => row.kind === "segment");
    assert.deepEqual(
      shown.map((row) => row.index),
      [0, 1, 2, 3, 4, 11],
      "The kept copy and the first three drops stay in view.",
    );
    const fold = view.rows.find((row) => row.kind === "fold");
    assert.ok(fold, "The other drops fold into one row.");
    assert.equal(
      fold.text,
      " Over-packed.",
      "The fold names the text it hides.",
    );
    assert.deepEqual(
      fold.rows.map((row) => row.at),
      [5, 6, 7, 8, 9, 10].map((s) => `00:00:${String(s).padStart(2, "0")}.000`),
      "The fold hides six drops and keeps each one's timestamp.",
    );
    assert.equal(view.rows.indexOf(fold), 5, "The fold sits where they were.");
  });

  it("leaves a run of drops unfolded when folding would hide only one", () => {
    const night = nightOf("Roll it.", ...Array(5).fill("Over-packed."), "Go.");
    const kept = [0, 1, 6].map((index) => recordOf(night, index));

    const view = cleaningView(night, kept);

    assert.ok(
      view.rows.every((row) => row.kind === "segment"),
      "Four drops in a row all stay in view: a fold of one would hide nothing worth hiding.",
    );
  });

  it("folds nothing when every copy survives", () => {
    const night = nightOf("Roll it.", ...Array(10).fill("Over-packed."));
    const all = night.segments.map((_, index) => recordOf(night, index));

    const view = cleaningView(night, all);

    assert.equal(view.rows.length, 11, "Every copy has its own row.");
    assert.equal(view.counts.dropped, 0, "Nothing was dropped.");
  });

  it("lists a record that pairs with no segment after the segment it follows", () => {
    const night = nightOf("Freya runs.", "The windmill burns.");
    const moved = { ...recordOf(night, 0), start: 500, end: 900 };

    const view = cleaningView(night, [moved, recordOf(night, 1)]);

    assert.deepEqual(
      view.rows.map((row) => row.kind),
      ["segment", "extra", "segment"],
      "The moved record sits after the segment it follows.",
    );
    assert.deepEqual(
      view.rows[1],
      {
        kind: "extra",
        at: "00:00:00.500",
        record: { text: "Freya runs.", visibility: "barovia/party" },
      },
      "The extra row carries the record's own start time.",
    );
    assert.equal(view.counts.dropped, 1, "Its segment has no record.");
  });

  it("finds both examples in the raw segments, whatever the records say", () => {
    const night = nightOf(
      "Roll it.",
      "Yeah.",
      "Yeah.",
      "Go.",
      ...Array(5).fill("Over-packed."),
      "Done.",
    );

    for (const records of [
      [],
      night.segments.map((_, index) => recordOf(night, index)),
    ]) {
      const view = cleaningView(night, records);
      assert.deepEqual(
        view.examples,
        [
          { label: "The 5 repetitions", index: 4 },
          { label: "Two people saying yeah?", index: 1 },
        ],
        "The examples come from the segments, not the records.",
      );
    }
  });
});

// A folder to run the command from: the real first Toe Wittine night in
// transcripts/, and a src/clean.ts the test writes.
function folderWithClean(t: TestContext, clean: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "clean-view-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "transcripts"));
  mkdirSync(path.join(dir, "src"));
  for (const file of [`${nightId}.json`, `${nightId}.meta.json`]) {
    copyFileSync(
      path.join(repo, "transcripts", file),
      path.join(dir, "transcripts", file),
    );
  }
  writeClean(dir, clean);
  return dir;
}

function writeClean(dir: string, clean: string): void {
  writeFileSync(path.join(dir, "src/clean.ts"), clean);
}

// A `clean` that keeps every segment, as it is or trimmed, under one
// visibility. It has no loop check.
const keepEvery = (trim: boolean, visibility = "toe-wittine/party") => `
export function clean(night: any) {
  return night.segments.map((segment: any) => ({
    night: night.id,
    start: segment.offsets.from,
    end: segment.offsets.to,
    campaign: night.campaign,
    visibility: ${JSON.stringify(visibility)},
    text: ${trim ? "segment.text.trim()" : "segment.text"},
  }));
}
`;

const throwing = `
export function clean(night: any): never {
  throw new Error("Cleaning broke on purpose.");
}
`;

// Runs `npm run clean:view` from `cwd` on a port the OS picks, waits for the
// line naming the address, and stops it when the test ends.
async function view(
  t: TestContext,
  cwd: string,
): Promise<{ url: string; output: () => string }> {
  const child = spawn(process.execPath, [script], {
    cwd,
    env: { ...process.env, CLEAN_PORT: "0" },
  });
  t.after(() => child.kill());
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve, reject) => {
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      const url = stdout.match(/http:\/\/localhost:\d+/)?.[0];
      if (url) resolve({ url, output: () => stdout });
    });
    child.on("exit", (code) =>
      reject(new Error(`clean:view exited ${code}: ${stderr}`)),
    );
  });
}

// The page's data, as its script reads it, from one load of the page.
async function load(url: string): Promise<CleaningPage> {
  const response = await fetch(url);
  assert.equal(response.status, 200, "The address it prints serves a page.");
  const json =
    /<script id="data" type="application\/json">([\s\S]*?)<\/script>/.exec(
      await response.text(),
    );
  assert.ok(json, "The page has its data script.");
  return JSON.parse(json[1]) as CleaningPage;
}

function viewOf(page: CleaningPage): CleaningView {
  assert.ok(
    !("error" in page),
    `The page shows no error: ${"error" in page && page.error}`,
  );
  return page;
}

describe("npm run clean:view", () => {
  it("serves Toe Wittine's first night run through src/clean.ts, and says how to stop it", async (t) => {
    const { url, output } = await view(t, folderWithClean(t, keepEvery(true)));

    assert.match(output(), /Ctrl\+C/, "It says how to stop the view.");
    const page = viewOf(await load(url));
    assert.equal(page.night, nightId, "It shows Toe Wittine's first night.");
    assert.deepEqual(
      page.counts,
      {
        segmentsIn: 3200,
        recordsOut: 3200,
        dropped: 0,
      },
      "A clean with no loop check keeps all 3,200 segments.",
    );
  });

  it("lands both examples on the same raw segments whatever clean does", async (t) => {
    const { url } = await view(t, folderWithClean(t, keepEvery(true)));

    const page = viewOf(await load(url));
    const at = (index: number) => segmentRows(page.rows)[index].at;
    assert.deepEqual(
      page.examples.map((example) => [example.label, at(example.index)]),
      [
        ["The 277 repetitions", "02:46:56.410"],
        ["Two people saying yeah?", "00:00:36.710"],
      ],
      "Each jump lands on its raw example, whatever clean kept.",
    );
    assert.ok(
      segmentRows(page.rows)
        .filter((row) => row.text === " Over-packed a little bit.")
        .every((row) => row.record),
      "With no loop check every copy survives.",
    );
  });

  it("runs the saved src/clean.ts again on every load", async (t) => {
    const dir = folderWithClean(t, keepEvery(true));
    const { url } = await view(t, dir);
    const first = viewOf(await load(url));
    assert.equal(
      segmentRows(first.rows)[0].record?.text[0],
      "I",
      "The first run trims the leading space.",
    );

    writeClean(dir, keepEvery(false, "toe-wittine/dm"));

    const second = viewOf(await load(url));
    assert.equal(
      segmentRows(second.rows)[0].record?.text[0],
      " ",
      "Without trim the record keeps its leading space.",
    );
    assert.equal(
      segmentRows(second.rows)[0].record?.visibility,
      "toe-wittine/dm",
      "The record shows the visibility clean gave it.",
    );
  });

  it("shows what clean threw instead of any records, and recovers once it's fixed", async (t) => {
    const dir = folderWithClean(t, throwing);
    const { url, output } = await view(t, dir);

    const broken = await load(url);
    assert.deepEqual(
      broken,
      {
        night: nightId,
        error: "Cleaning broke on purpose.",
      },
      "The page shows the error and no records at all.",
    );
    assert.match(
      output(),
      /Cleaning broke on purpose\./,
      "The terminal says what clean threw.",
    );

    writeClean(dir, keepEvery(true));

    assert.equal(
      viewOf(await load(url)).counts.recordsOut,
      3200,
      "Once clean is fixed, a refresh shows its records.",
    );
  });

  it("says when src/clean.ts exports no clean", async (t) => {
    const { url } = await view(t, folderWithClean(t, "export const x = 1;"));

    const page = await load(url);
    assert.ok("error" in page, "A file with no clean shows an error.");
    assert.match(page.error, /src\/clean\.ts has no clean function/);
  });
});
