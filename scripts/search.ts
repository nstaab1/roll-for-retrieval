// `npm run search -- "<question>"` prints the RETRIEVAL_K chunks nearest your
// question, nearest first, straight from the vector store. There is no
// reranker and no answer yet. It searches your index once `npm run ingest` has built one, and
// the shipped index before. One embedding call, for a millionth of a dollar.
//
// A ruler on top places every hit by its distance, so you see which hits
// crowd together and where the gaps are. Each hit follows in full, with the
// question's words lit up. With `--view` it serves the search view instead:
// a lane per night with each hit at its moment.
import path from "node:path";
import { parseArgs } from "node:util";
import * as choices from "../src/choices.ts";
import { sourceOf } from "../src/citation.ts";
import { openStep } from "../src/guide.ts";
import { search } from "../src/search.ts";
import {
  countChunks,
  findIndex,
  openStore,
  type Hit,
  type IndexSettings,
} from "../src/store.ts";
import { nightLanes, searchViewPage } from "./search-view.ts";
import { paint, terminalColumns, wrap, type Paint } from "./terminal.ts";
import { serveView, viewPort } from "./view.ts";

// Your k. Throws, naming the choice, until it is set.
export function kFrom({ RETRIEVAL_K }: Pick<typeof choices, "RETRIEVAL_K">) {
  if (RETRIEVAL_K === null) {
    throw new Error(
      `Pick RETRIEVAL_K in src/choices.ts. ${openStep("act-3", 4)}`,
    );
  }
  return RETRIEVAL_K;
}

export function describeIndex(
  file: string,
  count: number,
  { chunkSize, chunkOverlap, model }: IndexSettings,
): string {
  return `Searching ${file}: ${count} chunks at chunk size ${chunkSize}, overlap ${chunkOverlap}, embedded with ${model}.`;
}

// How the hits are laid out: the question whose words get lit, the width to
// fit, and how to style text, plain in the tests.
export interface Layout {
  question: string;
  width: number;
  paint?: Paint;
}

// Every hit's rank on one line, placed by its distance from the closest hit
// to the furthest. A number that would touch another stacks above it.
export function ruler(
  distances: number[],
  { width, paint: style = paint }: Layout,
): string[] {
  if (distances.length === 0) return [];
  const closest = Math.min(...distances);
  const furthest = Math.max(...distances);
  const span = width - 2;
  const line = Array.from({ length: span }, () => "─");
  const rows: string[][] = [];
  for (const [i, distance] of distances.entries()) {
    const at = Math.round(
      ((distance - closest) / (furthest - closest || 1)) * (span - 1),
    );
    line[at] = "┼";
    const label = String(i + 1);
    const start = Math.min(at, span - label.length);
    const fits = (row: string[]) =>
      row
        .slice(Math.max(0, start - 1), start + label.length + 1)
        .every((cell) => cell === " ");
    let row = rows.find(fits);
    if (!row) {
      row = Array.from({ length: span }, () => " ");
      rows.push(row);
    }
    row.splice(start, label.length, ...label);
  }
  const left = `closer ${closest.toFixed(3)}`;
  const right = `${furthest.toFixed(3)} further`;
  return [
    style("dim", `  ${left}${right.padStart(span - left.length)}`),
    // The first row sits on the line, so it prints last.
    ...rows
      .toReversed()
      .map((row) => `  ${style("bold", row.join("").trimEnd())}`),
    style("dim", `  ${line.join("")}`),
  ];
}

// Words too common to light up in a chunk.
const common = new Set(
  "about after again also been before being could does from have into just like more most much only other over said some such than that their them then there these they this those very were what when where which while will with would your".split(
    " ",
  ),
);

// The question's words worth lighting up: four letters or more, and not
// common.
function wordsOf(question: string): Set<string> {
  return new Set(
    (question.toLowerCase().match(/[a-z']+/g) ?? []).filter(
      (word) => word.length >= 4 && !common.has(word),
    ),
  );
}

// One hit: a rule with its rank, its whole text wrapped to the width with the
// question's words lit, then where it came from, its visibility and its
// distance.
export function formatHit(
  hit: Hit,
  rank: number,
  { question, width, paint: style = paint }: Layout,
): string[] {
  const lit = wordsOf(question);
  const light = (line: string) =>
    line
      .split(" ")
      .map((word) =>
        lit.has(word.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, ""))
          ? style(["bold", "yellow"], word)
          : word,
      )
      .join(" ");
  const head = `── #${rank} `;
  const foot = `— ${sourceOf(hit)} · ${hit.visibility} · distance ${hit.distance.toFixed(3)}`;
  return [
    style("dim", head + "─".repeat(Math.max(0, width - head.length))),
    ...wrap(hit.text, width - 2).map((line) => `  ${light(line)}`),
    style("dim", foot.padStart(width)),
  ];
}

// Everything the command prints after the index line: the ruler, then every
// hit.
export function formatHits(hits: Hit[], layout: Layout): string[] {
  return [
    ...ruler(
      hits.map((hit) => hit.distance),
      layout,
    ),
    "",
    ...hits.flatMap((hit, i) => formatHit(hit, i + 1, layout)),
  ];
}

const usage = 'Usage: npm run search -- "<question>" [--view]';

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({
      options: { view: { type: "boolean", default: false } },
      allowPositionals: true,
    });
    const question = positionals.join(" ").trim();
    if (question === "") {
      throw new Error(
        `Ask something: npm run search -- "How did the party destroy the windmill?"\n${usage}`,
      );
    }
    const k = kFrom(choices);
    const file = findIndex();
    const store = await openStore(file);
    let hits: Hit[];
    let indexLine: string;
    try {
      const count = await countChunks(store);
      indexLine = describeIndex(
        path.relative(process.cwd(), file),
        count,
        store.settings,
      );
      console.log(indexLine);
      hits = await search(store, question, k);
    } finally {
      await store.db.close();
    }
    if (values.view) {
      const page = searchViewPage({
        question,
        indexLine,
        hits: hits.map((hit) => ({ ...hit, source: sourceOf(hit) })),
        nights: nightLanes(),
      });
      const port = await serveView(page, viewPort);
      console.log(
        `The search view is at http://localhost:${port}. Press Ctrl+C to stop it.`,
      );
    } else {
      console.log(`The ${k} nearest "${question}", nearest first:\n`);
      const layout = { question, width: Math.min(terminalColumns(), 120) };
      console.log(formatHits(hits, layout).join("\n"));
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
