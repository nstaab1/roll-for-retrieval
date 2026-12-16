// The search view puts a search's hits in lanes, one per night, at the moment
// each chunk starts. These tests read the shipped transcripts' meta files and
// build the page from hand-written hits, so they need no key and no network.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  nightLanes,
  searchViewPage,
  type SearchView,
} from "../../scripts/search-view.ts";

const transcripts = path.resolve(import.meta.dirname, "../../transcripts");

// The view's data, as the page's script reads it.
function dataOf(page: string): SearchView {
  const json =
    /<script id="data" type="application\/json">([\s\S]*?)<\/script>/.exec(
      page,
    );
  assert.ok(json, "The page has its data script.");
  return JSON.parse(json[1]) as SearchView;
}

describe("the search view", () => {
  it("has a lane for every night, as long as its recording, in natural order", () => {
    const lanes = nightLanes(transcripts);

    assert.deepEqual(
      lanes.map((lane) => lane.night),
      [
        "barovia-2025-12-01",
        "barovia-2025-12-23",
        "barovia-2025-12-29",
        "barovia-2026-01-07",
        "toe-wittine-session-1",
        "toe-wittine-session-3",
        "toe-wittine-session-4.1",
      ],
    );
    const meta = JSON.parse(
      readFileSync(
        path.join(transcripts, "barovia-2025-12-01.meta.json"),
        "utf8",
      ),
    );
    assert.deepEqual(lanes[0], {
      night: "barovia-2025-12-01",
      campaign: "barovia",
      lengthMs: Math.round(meta.audioSeconds * 1000),
      length: "2:25:34",
    });
  });

  it("puts session 10 after session 3", (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "lanes-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const night of ["toe-wittine-session-10", "toe-wittine-session-3"]) {
      writeFileSync(
        path.join(dir, `${night}.meta.json`),
        JSON.stringify({ campaign: "toe-wittine", audioSeconds: 60 }),
      );
    }

    assert.deepEqual(
      nightLanes(dir).map((lane) => lane.night),
      ["toe-wittine-session-3", "toe-wittine-session-10"],
    );
  });

  it("carries the hits to the page unchanged, with nothing that ends its data", () => {
    const text = "</script><b>The windmill burns.</b>";
    const view: SearchView = {
      question: "How did the party destroy the windmill?",
      indexLine: "Searching index/shipped.tar.gz: 1021 chunks.",
      hits: [
        {
          night: "barovia-2026-01-07",
          start_ms: 731_320,
          end_ms: 760_000,
          document: null,
          campaign: "barovia",
          visibility: "barovia/party",
          text,
          distance: 0.41237,
          source: "barovia-2026-01-07 at 0:12:11",
        },
      ],
      nights: nightLanes(transcripts),
    };

    const page = searchViewPage(view);

    assert.ok(
      !page.includes(text),
      "A chunk holding </script> would end the page's data early.",
    );
    assert.deepEqual(dataOf(page), view);
  });
});
