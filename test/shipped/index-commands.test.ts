// `npm run ingest` and `npm run search`: the choices they need and how search
// prints what it found. These tests need no key and no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { settingsFrom } from "../../scripts/ingest.ts";
import {
  describeIndex,
  formatHit,
  formatHits,
  kFrom,
  ruler,
  type Layout,
} from "../../scripts/search.ts";
import { formatMoment } from "../../src/citation.ts";
import { models } from "../../src/config.ts";
import type { Hit } from "../../src/store.ts";

describe("npm run ingest", () => {
  it("builds at your chunk values with the workshop's embedding model", () => {
    assert.deepEqual(settingsFrom({ CHUNK_SIZE: 900, CHUNK_OVERLAP: 0 }), {
      chunkSize: 900,
      chunkOverlap: 0,
      model: models.embedding,
    });
  });

  it("asks for each chunk value you haven't picked, and where to pick it", () => {
    assert.throws(
      () => settingsFrom({ CHUNK_SIZE: null, CHUNK_OVERLAP: 1 }),
      /^Error: Pick CHUNK_SIZE in src\/choices\.ts\. Open https:\/\/nstaab1\.github\.io\/roll-for-retrieval\/act-2\.html#step-4, step 4\./,
    );
    assert.throws(
      () => settingsFrom({ CHUNK_SIZE: 600, CHUNK_OVERLAP: null }),
      /^Error: Pick CHUNK_OVERLAP in src\/choices\.ts/,
    );
  });
});

describe("npm run search", () => {
  it("asks for RETRIEVAL_K until you pick it", () => {
    assert.throws(
      () => kFrom({ RETRIEVAL_K: null }),
      /^Error: Pick RETRIEVAL_K in src\/choices\.ts\. Open https:\/\/nstaab1\.github\.io\/roll-for-retrieval\/act-3\.html#step-4, step 4\.$/,
    );
    assert.equal(kFrom({ RETRIEVAL_K: 12 }), 12);
  });

  it("says which index it searches and what that index was built at", () => {
    assert.equal(
      describeIndex("index/shipped.tar.gz", 1021, {
        chunkSize: 600,
        chunkOverlap: 1,
        model: "openai/text-embedding-3-small",
      }),
      "Searching index/shipped.tar.gz: 1021 chunks at chunk size 600, overlap 1, embedded with openai/text-embedding-3-small.",
    );
  });

  it("prints a moment in a night as hours, minutes and seconds", () => {
    assert.equal(formatMoment(731_320), "0:12:11");
    assert.equal(formatMoment(5_397_000), "1:29:57");
  });

  const hit: Hit = {
    night: "barovia-2026-01-07",
    start_ms: 731_320,
    end_ms: 760_000,
    document: null,
    campaign: "barovia",
    visibility: "barovia/party",
    text: "You start the fire.\nThe windmill starts to take off in flames.",
    distance: 0.41237,
  };

  // Text exactly as printed, with no colour, so the tests read the layout.
  const plain: Layout = {
    question: "How did the party destroy the windmill?",
    width: 70,
    paint: (_, text) => text,
  };

  it("prints a night's hit whole: its rank, its text wrapped, then its night, moment, visibility and distance", () => {
    const lines = formatHit(
      {
        ...hit,
        text: "You start the fire.\nThe windmill starts to take off in flames, and the sails catch one by one.",
      },
      3,
      plain,
    );

    assert.deepEqual(lines, [
      `── #3 ${"─".repeat(64)}`,
      "  You start the fire. The windmill starts to take off in flames, and",
      "  the sails catch one by one.",
      "      — barovia-2026-01-07 at 0:12:11 · barovia/party · distance 0.412",
    ]);
  });

  it("prints a document's hit by its name, and never cuts its text short", () => {
    const lines = formatHit(
      {
        ...hit,
        night: null,
        start_ms: null,
        end_ms: null,
        document: "barovia-strahd-plan",
        campaign: null,
        visibility: "barovia/dm",
        text: "word ".repeat(100),
      },
      12,
      plain,
    );

    assert.equal(lines[0].slice(0, 7), "── #12 ");
    assert.equal(
      lines.slice(1, -1).join(" ").split(/\s+/).filter(Boolean).length,
      100,
    );
    assert.match(
      lines.at(-1)!,
      /— barovia-strahd-plan · barovia\/dm · distance 0\.412$/,
    );
  });

  it("lights up the question's words in a hit's text, and not the common ones", () => {
    const [, text] = formatHit(
      {
        ...hit,
        text: "What would the party do? The windmill burns, and the Windmill!",
      },
      1,
      {
        ...plain,
        question: "What would the party do with the windmill?",
        paint: (format, text) =>
          String(format).includes("yellow") ? `[${text}]` : text,
      },
    );

    assert.equal(
      text,
      "  What would the [party] do? The [windmill] burns, and the [Windmill!]",
      "Only the question's telling words light up, whatever their case or punctuation.",
    );
  });

  it("puts every hit's rank on a ruler from the closest distance to the furthest", () => {
    assert.deepEqual(ruler([0.3, 0.4, 0.5], { ...plain, width: 40 }), [
      "  closer 0.300             0.500 further",
      "  1                  2                 3",
      `  ┼${"─".repeat(18)}┼${"─".repeat(17)}┼`,
    ]);
  });

  it("stacks a rank above another when the two would touch on the ruler", () => {
    assert.deepEqual(ruler([0.3, 0.3, 0.301, 0.5], { ...plain, width: 40 }), [
      "  closer 0.300             0.500 further",
      "  3",
      "  2",
      "  1                                    4",
      `  ┼${"─".repeat(36)}┼`,
    ]);
  });

  it("leaves a gap of one column between two ranks on the ruler, or stacks them", () => {
    assert.deepEqual(
      ruler([0.3, 0.3 + 0.2 / 37, 0.5], { ...plain, width: 40 }),
      [
        "  closer 0.300             0.500 further",
        "   2",
        "  1                                    3",
        `  ┼┼${"─".repeat(35)}┼`,
      ],
    );
  });

  it("prints plain text with no colour codes when NO_COLOR is set", (t) => {
    const saved = {
      NO_COLOR: process.env.NO_COLOR,
      FORCE_COLOR: process.env.FORCE_COLOR,
    };
    t.after(() => {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    process.env.NO_COLOR = "1";
    delete process.env.FORCE_COLOR;

    const { paint: _, ...layout } = plain;
    const printed = formatHits([hit, { ...hit, distance: 0.5 }], layout).join(
      "\n",
    );

    assert.ok(
      !printed.includes("\x1b"),
      "With NO_COLOR set, the output carries no escape codes.",
    );
    assert.match(printed, /windmill/);
  });
});
