// The compare view: `npm run compare -- <audio> --view` writes one page beside
// the clip and serves it, so the codespace opens it in a browser. The page
// shows both runs' settings, then the transcript as one text where local and
// hosted agree and a fork where they don't. It lines up an Act 1 clip, not a
// whole night.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { models } from "../src/config.ts";
import { whisperModels } from "../src/local-models.ts";
import type {
  HostedTranscript,
  Meta,
  Segment,
  WhisperParams,
} from "../src/transcript.ts";

// The port the view serves on. devcontainer.json opens a browser when it does.
export const compareViewPort = 4173;

// One piece of the stream, in clip order. `same` is words both runs heard,
// shown once in the local spelling. `fork` is where they heard different
// words, either side possibly empty. `segment` marks where a local segment
// starts, `at` minutes and seconds into the clip.
export type Piece =
  | { kind: "same"; words: string[] }
  | { kind: "fork"; local: string[]; hosted: string[] }
  | { kind: "segment"; at: string };

// One word of a transcript. `key` is what alignment compares: lower case,
// with the punctuation at either end gone. `at` is set on a local word that
// opens a segment.
interface Word {
  text: string;
  key: string;
  at?: string;
}

// A stretch the alignment found: both sides agree, or they differ. Each side
// is a range of word indexes, end excluded.
interface Block {
  same: boolean;
  local: [number, number];
  hosted: [number, number];
}

// The alignment table has one cell per pair of words. An Act 1 clip is about
// 900 by 500; a whole night is 20,000 by 13,000 and would take gigabytes.
const maxCells = 20_000_000;

// Treat one or two words as stray when the differences total more than
// eight words. A longer phrase needs at least ten times its length in
// differing words on each side, so a small correction keeps its context.
const strayGap = 8;
const gapRatio = 10;

// The transcript as the page shows it: one text where both runs heard the
// same words, and a fork where they didn't.
export function stream(segments: Segment[], hostedText: string): Piece[] {
  const local = segments.flatMap((segment) =>
    words(segment.text).map((word, index) =>
      index === 0 ? { ...word, at: shortTime(segment.timestamps.from) } : word,
    ),
  );
  const hosted = words(hostedText);
  return piecesOf(align(local, hosted), local, hosted);
}

function words(text: string): Word[] {
  return text
    .replace(/—/g, "— ")
    .split(/\s+/)
    .filter(Boolean)
    .map((text) => ({ text, key: keyOf(text) }));
}

function keyOf(word: string): string {
  return word
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

// "00:03:45,000" as "3:45".
function shortTime(timestamp: string): string {
  const [h, m, s] = timestamp.split(",")[0].split(":").map(Number);
  return `${h * 60 + m}:${String(s).padStart(2, "0")}`;
}

// Unpair stray words first. Otherwise a single "the" can hide how much
// of the transcript is missing on either side of a shared phrase.
function align(local: Word[], hosted: Word[]): Block[] {
  const pairs = longestCommonWords(local, hosted);
  const unpair = (
    stray: (length: number, before: number, after: number) => boolean,
  ) => {
    const blocks = blocksFromPairs(pairs, local, hosted);
    blocks.forEach((block, index) => {
      if (!block.same) return;
      const before = changed(blocks[index - 1]);
      const after = changed(blocks[index + 1]);
      if (before && after && stray(width(block.local), before, after)) {
        pairs.fill(-1, ...block.local);
      }
    });
  };
  unpair((length, before, after) => length <= 2 && before + after > strayGap);
  unpair(
    (length, before, after) =>
      length > 2 && Math.min(before, after) >= gapRatio * length,
  );
  return blocksFromPairs(pairs, local, hosted);
}

const width = ([from, to]: [number, number]) => to - from;

const changed = (block: Block | undefined) =>
  block && !block.same ? width(block.local) + width(block.hosted) : 0;

// For each local word, the index of the hosted word it pairs with, or -1. The
// pairing is the longest run of words both sides share in order. Words that
// are only punctuation pair with nothing.
function longestCommonWords(local: Word[], hosted: Word[]): Int32Array {
  const a = local.flatMap((w, i) => (w.key ? [i] : []));
  const b = hosted.flatMap((w, j) => (w.key ? [j] : []));
  const n = a.length;
  const m = b.length;
  if (n * m > maxCells) {
    throw new Error(
      `The compare view lines up an Act 1 clip, and these transcripts are ${n} and ${m} words long. Compare a clip of ten minutes or so.`,
    );
  }
  const row = m + 1;
  const table = new Uint32Array((n + 1) * row);
  const same = (i: number, j: number) => local[a[i]].key === hosted[b[j]].key;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * row + j] = same(i, j)
        ? table[(i + 1) * row + j + 1] + 1
        : Math.max(table[(i + 1) * row + j], table[i * row + j + 1]);
    }
  }
  const pairs = new Int32Array(local.length).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (same(i, j)) {
      pairs[a[i]] = b[j];
      i++;
      j++;
    } else if (table[(i + 1) * row + j] >= table[i * row + j + 1]) i++;
    else j++;
  }
  return pairs;
}

// Walks both runs together: paired words extend a `same` block, and every
// unpaired word up to the next pair goes in one block that differs. A block
// that differs only in punctuation counts as the same.
function blocksFromPairs(
  pairs: Int32Array,
  local: Word[],
  hosted: Word[],
): Block[] {
  const blocks: Block[] = [];
  let l = 0;
  let h = 0;
  while (l < local.length || h < hosted.length) {
    if (l < local.length && pairs[l] === h) {
      const last = blocks.at(-1);
      if (last?.same) {
        last.local[1] = ++l;
        last.hosted[1] = ++h;
      } else {
        blocks.push({ same: true, local: [l, ++l], hosted: [h, ++h] });
      }
      continue;
    }
    const from: [number, number] = [l, h];
    while (l < local.length && pairs[l] < 0) l++;
    h = l < local.length ? pairs[l] : hosted.length;
    const differs = [
      ...local.slice(from[0], l),
      ...hosted.slice(from[1], h),
    ].some((w) => w.key);
    blocks.push({ same: !differs, local: [from[0], l], hosted: [from[1], h] });
  }
  return blocks;
}

// The blocks as pieces, with a segment marker wherever a local segment starts.
// A segment that starts inside a fork leaves the fork whole.
function piecesOf(blocks: Block[], local: Word[], hosted: Word[]): Piece[] {
  const pieces: Piece[] = [];
  const marker = (word: Word | undefined) => {
    if (word?.at) pieces.push({ kind: "segment", at: word.at });
  };
  for (const block of blocks) {
    const [lFrom, lTo] = block.local;
    if (block.same) {
      for (let l = lFrom; l < lTo; l++) {
        marker(local[l]);
        const last = pieces.at(-1);
        if (last?.kind === "same") last.words.push(local[l].text);
        else pieces.push({ kind: "same", words: [local[l].text] });
      }
      continue;
    }
    if (lTo > lFrom) marker(local[lFrom]);
    pieces.push({
      kind: "fork",
      local: local.slice(lFrom, lTo).map((w) => w.text),
      hosted: hosted.slice(...block.hosted).map((w) => w.text),
    });
  }
  return pieces;
}

// One setting a run used. `recorded` says whether the run's own file holds the
// value; when it doesn't, the value is what the code does.
export interface Setting {
  name: string;
  value: string;
  recorded: boolean;
  why: string;
}

// Each run's settings, read from its files where they record one. `params` is
// what whisper-cli wrote into the local JSON, missing from older files.
export function runSettings(
  meta: Meta,
  hosted: HostedTranscript,
  params: WhisperParams | undefined,
): { local: Setting[]; hosted: Setting[] } {
  const recorded = params !== undefined;
  const weights = params
    ? path.basename(params.model)
    : ((whisperModels as Record<string, string | undefined>)[meta.model] ??
      "unknown");
  return {
    local: [
      {
        name: "model",
        value: meta.model,
        recorded: true,
        why: `The Whisper model whisper-cli ran. ${models.localTranscriptionSlower} hears more than ${models.localTranscription} and takes longer.`,
      },
      {
        name: "weights",
        value: weights,
        recorded,
        why: "The model file. A q5 in its name means each weight is kept in about 5 bits: a smaller file and a faster run, a little less accurate.",
      },
      {
        name: "language",
        value: params?.language ?? "en",
        recorded,
        why: "The language whisper-cli was told the audio is in. The transcribe command names none, so it's whisper-cli's default.",
      },
      {
        name: "translate",
        value: String(params?.translate ?? false),
        recorded,
        why: "Whisper writes down what it hears. true would translate it into English first.",
      },
      {
        name: "temperature",
        value: "0, raised on a stuck segment",
        recorded: false,
        why: "whisper-cli's default. At 0 it picks the likeliest word, and it retries a segment that repeats itself hotter.",
      },
      {
        name: "threads",
        value: "one per core",
        recorded: false,
        why: "The transcribe command passes -t with the machine's core count. More cores cut the wall time and change no word.",
      },
    ],
    hosted: [
      {
        name: "model",
        value: hosted.model,
        recorded: true,
        why: "The hosted model your Act 1 call sends the clip to, named in src/config.ts.",
      },
      {
        name: "language",
        value: "not sent",
        recorded: false,
        why: "The call names no language, so the model works it out from the audio.",
      },
      {
        name: "prompt",
        value: "not sent",
        recorded: false,
        why: "A prompt can list names like Morgantha so the model spells them right. The call sends none.",
      },
      {
        name: "temperature",
        value: "not sent",
        recorded: false,
        why: "The provider's default applies. Nothing in the call changes it.",
      },
      {
        name: "response format",
        value: "json, text only",
        recorded: false,
        why: "The default. It carries the words and no timestamps; verbose_json, which would carry them, is refused.",
      },
    ],
  };
}

// One run's card at the top of the page.
export interface RunCard {
  heading: string;
  wallTime: string;
  dollars: string;
  file: string;
  settings: Setting[];
}

// Everything the page shows.
export interface View {
  title: string;
  clip: string;
  audioLength: string;
  local: RunCard;
  hosted: RunCard;
  pieces: Piece[];
}

const template = path.join(import.meta.dirname, "compare-view.html");

// The page: the template with the view's data in it. `<` is escaped so no
// transcript can close the data's script tag.
export function viewPage(view: View): string {
  const data = JSON.stringify(view).replace(/</g, "\\u003c");
  return readFileSync(template, "utf8").replace("/*DATA*/", () => data);
}

// Serves the page at `port` until Ctrl+C. It listens on every address, so the
// codespace's port forwarding finds it whether localhost means IPv4 or IPv6.
// Resolves with the port, which is the OS's pick when `port` is 0.
export function serveView(page: string, port: number): Promise<number> {
  const server = createServer((request, response) => {
    if (request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page);
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "EADDRINUSE"
          ? new Error(
              `Port ${port} is busy, most likely with another compare view. Press Ctrl+C in the terminal that runs it, then run this again.`,
            )
          : error,
      );
    });
    server.listen(port, () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
}
