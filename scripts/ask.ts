// `npm run ask -- "<question>"` asks your pipeline a question and prints the
// answer, the sources it cited, and the chunks the prompt held with their
// reranker scores. Once you pick a relevance threshold, it says when the gate
// answered instead of the model. `--user <name>` asks as a member of
// members.json. It searches your index once `npm run ingest` has built one,
// and the shipped index before. One embedding call and one answer call, for a few hundredths
// of a cent.
//
// With `--view` it serves the ask view instead, a page that runs this command
// afresh for each question you ask it. With `--json` it prints the ask view's
// data for one ask in place of the text.
import path from "node:path";
import { parseArgs } from "node:util";
import * as choices from "../src/choices.ts";
import {
  citationOf,
  formatCitation,
  sourceOf,
  type Citation,
} from "../src/citation.ts";
import {
  ask,
  lookUpAsker,
  type AskSettings,
  type Asked,
  type Asker,
} from "../src/ask.ts";
import { dontKnow } from "../src/gate.ts";
import { openStep } from "../src/guide.ts";
import type { Ranked } from "../src/rerank.ts";
import { membersFileName } from "../src/members.ts";
import { countChunks, findIndex, openStore, type Hit } from "../src/store.ts";
import { serveAskView } from "./ask-view.ts";
import { describeIndex } from "./search.ts";

// The five choices the pipeline reads from src/choices.ts.
type AskChoices = Pick<
  typeof choices,
  | "RETRIEVAL_K"
  | "RERANK_DEPTH"
  | "CHUNKS_KEPT"
  | "REFUSAL_INSTRUCTION"
  | "RELEVANCE_THRESHOLD"
>;

// Your Act 3 and Act 4 choices, and your relevance threshold once you pick
// it. Throws, naming the first act choice unset and the step that picks it.
export function settingsFrom({
  RETRIEVAL_K,
  RERANK_DEPTH,
  CHUNKS_KEPT,
  REFUSAL_INSTRUCTION,
  RELEVANCE_THRESHOLD,
}: AskChoices): AskSettings {
  for (const [name, value, page] of [
    ["RETRIEVAL_K", RETRIEVAL_K, "act-3"],
    ["RERANK_DEPTH", RERANK_DEPTH, "act-4"],
    ["CHUNKS_KEPT", CHUNKS_KEPT, "act-4"],
    ["REFUSAL_INSTRUCTION", REFUSAL_INSTRUCTION, "act-4"],
  ] as const) {
    if (value === null) {
      throw new Error(`Pick ${name} in src/choices.ts. ${openStep(page, 4)}`);
    }
  }
  return {
    k: RETRIEVAL_K!,
    depth: RERANK_DEPTH!,
    kept: CHUNKS_KEPT!,
    refusal: REFUSAL_INSTRUCTION!,
    ...(RELEVANCE_THRESHOLD !== null && { threshold: RELEVANCE_THRESHOLD }),
  };
}

// Search, rerank and prompt sizes, and the relevance gate once there is one.
export function describeSettings({
  k,
  depth,
  kept,
  threshold,
}: AskSettings): string {
  const sizes = `Search returns ${k}, the reranker scores ${depth}, the prompt keeps ${kept}.`;
  return threshold === undefined
    ? sizes
    : `${sizes} A best score under ${threshold} gets "${dontKnow}"`;
}

// A reranker score with two significant figures, so a tiny one still shows.
export const formatScore = (score: number) => score.toPrecision(2);

// Who is asking and what the members file lets them see.
export function describeAsker({ name, allowed }: Asker): string {
  if (name === undefined) {
    return `Asking as nobody, so ${membersFileName} allows nothing.`;
  }
  if (allowed.length === 0) {
    return `Asking as ${name}, whom ${membersFileName} allows nothing.`;
  }
  return `Asking as ${name}, who may see ${allowed.join(", ")}.`;
}

// The answer, what it cites, and what the prompt held, or would have held when
// the relevance gate answered.
export function formatAsked({ text, citations, kept, gated }: Asked): string[] {
  const lines = [text, ""];
  if (citations.length === 0) lines.push("Cited: nothing.");
  else {
    lines.push("Cited:");
    for (const citation of citations) {
      lines.push(`  ${formatCitation(citation)}`);
    }
  }
  if (gated) {
    lines.push(
      "",
      "The best score is under your threshold, so the model wasn't asked.",
      `The ${kept.length} chunks the prompt would have held, best first:`,
    );
  } else {
    lines.push("", `The ${kept.length} chunks in the prompt, best first:`);
  }
  const width = Math.max(
    ...kept.map((chunk) => formatScore(chunk.score).length),
  );
  for (const [i, chunk] of kept.entries()) {
    lines.push(
      `${String(i + 1).padStart(2)}  ${formatScore(chunk.score).padEnd(width)}  ${sourceOf(chunk)}  ${chunk.visibility}`,
    );
  }
  return lines;
}

// One hit in the ask view's search column, as search returned it.
export interface SearchCard {
  source: string;
  visibility: string;
  text: string;
  distance: number;
  // Whether its visibility is a campaign's DM-only content, its `dm`, which a
  // player's results show only before the access fix.
  dmOnly: boolean;
  // Whether it falls under RERANK_DEPTH, so the reranker never scores it.
  underDepthCut: boolean;
}

// One chunk in the ask view's rerank column, best first.
export interface RerankCard {
  score: number;
  // Where search put it, counted from 1, which is its place in the search
  // column.
  searchRank: number;
  // Whether the reranker moved it nearer the top than search had it, further
  // down, or left it where it was.
  move: "up" | "down" | "stayed";
  // Whether it falls under CHUNKS_KEPT, so it stays out of the prompt.
  underKeptCut: boolean;
}

// One kept chunk in the ask view's prompt column.
export interface PromptCard {
  // The number the prompt gives it, which the model cites it by.
  number: number;
  searchRank: number;
  // Whether its citation is among the answer's. A document's chunks share
  // one, so every kept chunk of a cited document is marked.
  cited: boolean;
}

// The relevance gate's verdict: the reranker's best score against your
// threshold, and whether the gate answered instead of the model.
export interface GateVerdict {
  threshold: number;
  // Null when the reranker scored nothing.
  best: number | null;
  answered: boolean;
}

// What the ask view shows for one ask: the question, the lines the terminal
// prints above the answer, the pipeline's columns, then the answer and its
// citations, each written as the commands write it. `npm run ask -- --json`
// prints it.
export interface AskView {
  question: string;
  askerLine: string;
  settingsLine: string;
  indexLine: string;
  // Every hit search returned, nearest first.
  search: SearchCard[];
  // Every chunk the reranker scored, best first.
  rerank: RerankCard[];
  // The kept chunks, as the prompt numbers them, or would have when the
  // relevance gate answered.
  prompt: PromptCard[];
  // Null until you pick a relevance threshold, as the pipeline has no gate.
  gate: GateVerdict | null;
  answer: string;
  citations: string[];
}

// Whether two citations name the same source. A night's chunks are told apart
// by the millisecond they start, finer than the moment the commands print.
function sameCitation(a: Citation, b: Citation): boolean {
  return "night" in a
    ? "night" in b && a.night === b.night && a.start_ms === b.start_ms
    : "document" in b && a.document === b.document;
}

// Where search put a chunk the reranker scored, counted from 1. The reranker
// only sorts search's hits, so a chunk missing from them is a broken run.
function searchRankOf(chunk: Ranked, hits: Hit[]): number {
  const citation = citationOf(chunk);
  const index = hits.findIndex(
    (hit) => hit.text === chunk.text && sameCitation(citationOf(hit), citation),
  );
  if (index === -1) {
    throw new Error(
      `The reranker scored a chunk search never returned: ${sourceOf(chunk)}.`,
    );
  }
  return index + 1;
}

// The ask view's data for one ask at `settings`, from the index `indexLine`
// describes.
export function askView(
  question: string,
  asked: Asked,
  settings: AskSettings,
  indexLine: string,
): AskView {
  const rerank: RerankCard[] = asked.ranked.map((chunk, i) => {
    const searchRank = searchRankOf(chunk, asked.hits);
    return {
      score: chunk.score,
      searchRank,
      move: i + 1 < searchRank ? "up" : i + 1 > searchRank ? "down" : "stayed",
      underKeptCut: i >= settings.kept,
    };
  });
  return {
    question,
    askerLine: describeAsker(asked.asker),
    settingsLine: describeSettings(settings),
    indexLine,
    search: asked.hits.map((hit, i) => ({
      source: sourceOf(hit),
      visibility: hit.visibility,
      text: hit.text,
      distance: hit.distance,
      dmOnly: hit.visibility.endsWith("/dm"),
      underDepthCut: i >= settings.depth,
    })),
    rerank,
    // The kept chunks are the reranker's best, so each shares its rerank
    // card's search rank.
    prompt: asked.kept.map((chunk, i) => {
      const citation = citationOf(chunk);
      return {
        number: i + 1,
        searchRank: rerank[i].searchRank,
        cited: asked.citations.some((cited) => sameCitation(cited, citation)),
      };
    }),
    gate:
      settings.threshold === undefined
        ? null
        : {
            threshold: settings.threshold,
            best:
              asked.ranked.length === 0
                ? null
                : Math.max(...asked.ranked.map((chunk) => chunk.score)),
            answered: asked.gated,
          },
    answer: asked.text,
    citations: asked.citations.map(formatCitation),
  };
}

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({
      options: {
        user: { type: "string" },
        view: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const question = positionals.join(" ").trim();
    if (values.view) {
      // Each ask runs this command afresh, so an unset choice would fail every
      // one. Say so now, as the terminal would, before serving anything.
      settingsFrom(choices);
      await serveAskView({
        ...(question !== "" && { question }),
        ...(values.user !== undefined && { member: values.user }),
      });
    } else {
      if (question === "") {
        throw new Error(
          'Ask something: npm run ask -- --user katie "What does Blinsky sell?"',
        );
      }
      // With --json, only the view's data goes to stdout.
      const say = (line: string) => {
        if (!values.json) console.log(line);
      };
      const settings = settingsFrom(choices);
      const asker = lookUpAsker(values.user);
      const file = findIndex();
      const store = await openStore(file);
      try {
        say(describeAsker(asker));
        const indexLine = describeIndex(
          path.relative(process.cwd(), file),
          await countChunks(store),
          store.settings,
        );
        say(indexLine);
        say(`${describeSettings(settings)}\n`);
        const asked = await ask(store, question, settings, asker);
        if (values.json) {
          console.log(
            JSON.stringify(askView(question, asked, settings, indexLine)),
          );
        } else {
          console.log(formatAsked(asked).join("\n"));
        }
      } finally {
        await store.db.close();
      }
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
