// The ask view: `npm run ask -- --view` serves a page that runs the ask
// command afresh for each question and shows what it prints. These tests
// build the view's data from hand-written asks, and run the command as a child
// process with the presenter's choices on a port the OS picks. They need no
// key and no network beyond localhost.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { AskPage, AskReply } from "../../scripts/ask-view.ts";
import { askView, describeAsker, describeSettings } from "../../scripts/ask.ts";
import type { Asked } from "../../src/ask.ts";
import type { Ranked } from "../../src/rerank.ts";
import type { Hit } from "../../src/store.ts";
import { loadMembers } from "../../src/members.ts";

const repo = path.resolve(import.meta.dirname, "../..");
const script = path.join(repo, "scripts/ask.ts");
// Loaded before the command, it hands it the presenter's choices.
const presenterChoices = path.join(repo, "test/presenter-choices.ts");

// One ask through a run of five hits, written by hand: search finds them in
// this order, the reranker scores the first four, and the prompt keeps three.
const hit = (fields: Partial<Hit>, distance: number): Hit => ({
  night: null,
  start_ms: null,
  end_ms: null,
  document: null,
  campaign: null,
  visibility: "barovia/party",
  text: "",
  distance,
  ...fields,
});
const atBlinskys = hit(
  {
    night: "barovia-2025-12-01",
    start_ms: 10_000,
    campaign: "barovia",
    text: "Blinsky's toy shop.",
  },
  0.3,
);
const planOne = hit(
  {
    document: "barovia-strahd-plan",
    visibility: "barovia/dm",
    text: "Strahd's plan, part one.",
  },
  0.35,
);
const atTheMill = hit(
  {
    night: "barovia-2025-12-01",
    start_ms: 20_000,
    campaign: "barovia",
    text: "The windmill.",
  },
  0.4,
);
const planTwo = hit(
  {
    document: "barovia-strahd-plan",
    visibility: "barovia/dm",
    text: "Strahd's plan, part two.",
  },
  0.45,
);
const inWittine = hit(
  {
    night: "toe-wittine-2025-11-20",
    start_ms: 5_000,
    campaign: "toe-wittine",
    visibility: "toe-wittine/party",
    text: "The altar.",
  },
  0.5,
);
const settings = { k: 5, depth: 4, kept: 3, refusal: "Say so." };
const reranked: Ranked[] = [
  { ...planTwo, score: 0.9 },
  { ...planOne, score: 0.8 },
  { ...atBlinskys, score: 0.5 },
  { ...atTheMill, score: 0.2 },
];
const asked: Asked = {
  text: "Strahd plans it all.",
  citations: [{ document: "barovia-strahd-plan" }],
  asker: { name: "katie", allowed: ["barovia/party", "toe-wittine/party"] },
  gated: false,
  hits: [atBlinskys, planOne, atTheMill, planTwo, inWittine],
  ranked: reranked,
  kept: reranked.slice(0, 3),
};

const indexLine =
  "Searching index/shipped.tar.gz: 1021 chunks at chunk size 600, overlap 1, embedded with openai/text-embedding-3-small.";

describe("the ask view's data", () => {
  it("carries the question and the asker, settings and index lines as the terminal writes them", () => {
    const view = askView("What does Blinsky sell?", asked, settings, indexLine);

    assert.equal(view.question, "What does Blinsky sell?");
    assert.equal(view.askerLine, describeAsker(asked.asker));
    assert.equal(
      view.askerLine,
      "Asking as katie, who may see barovia/party, toe-wittine/party.",
    );
    assert.equal(view.settingsLine, describeSettings(settings));
    assert.equal(view.indexLine, indexLine);
  });

  it("carries the answer and each citation as the commands write it", () => {
    const view = askView(
      "What does Blinsky sell?",
      {
        ...asked,
        citations: [
          { night: "barovia-2025-12-01", start_ms: 44_750 },
          { document: "barovia-strahd-plan" },
        ],
      },
      settings,
      indexLine,
    );

    assert.equal(view.answer, "Strahd plans it all.");
    assert.deepEqual(view.citations, [
      "barovia-2025-12-01 at 0:00:44",
      "barovia-strahd-plan",
    ]);
  });
});

describe("the ask view's columns", () => {
  it("lists every hit in search order with its distance, and marks the ones under the depth cut", () => {
    const view = askView("Who?", asked, settings, indexLine);

    assert.deepEqual(
      view.search.map((card) => [card.source, card.distance]),
      [
        ["barovia-2025-12-01 at 0:00:10", 0.3],
        ["barovia-strahd-plan", 0.35],
        ["barovia-2025-12-01 at 0:00:20", 0.4],
        ["barovia-strahd-plan", 0.45],
        ["toe-wittine-2025-11-20 at 0:00:05", 0.5],
      ],
      "The search column lists every hit, nearest first.",
    );
    assert.deepEqual(
      view.search.map((card) => card.underDepthCut),
      [false, false, false, false, true],
      "With RERANK_DEPTH 4, only the fifth hit falls under the depth cut.",
    );
    assert.deepEqual(
      view.search[1],
      {
        source: "barovia-strahd-plan",
        visibility: "barovia/dm",
        text: "Strahd's plan, part one.",
        distance: 0.35,
        dmOnly: true,
        underDepthCut: false,
      },
      "Each search card carries its chunk's source, visibility, text and distance, so a click can show it whole.",
    );
  });

  it("marks the chunks whose visibility is a campaign's DM-only content", () => {
    const view = askView("Who?", asked, settings, indexLine);

    assert.deepEqual(
      view.search.map((card) => [card.visibility, card.dmOnly]),
      [
        ["barovia/party", false],
        ["barovia/dm", true],
        ["barovia/party", false],
        ["barovia/dm", true],
        ["toe-wittine/party", false],
      ],
      "A campaign's dm visibility is DM-only content, which a player's results would leak.",
    );
  });

  it("lists the scored chunks best first, each with its search rank and which way the reranker moved it", () => {
    const view = askView("Who?", asked, settings, indexLine);

    assert.deepEqual(
      view.rerank.map(({ score, searchRank, move }) => [
        score,
        searchRank,
        move,
      ]),
      [
        [0.9, 4, "up"],
        [0.8, 2, "stayed"],
        [0.5, 1, "down"],
        [0.2, 3, "down"],
      ],
      "Search's fourth hit scored best, so the reranker moved it up to first.",
    );
  });

  it("marks the scored chunks under the kept cut", () => {
    const view = askView("Who?", asked, settings, indexLine);

    assert.deepEqual(
      view.rerank.map((card) => card.underKeptCut),
      [false, false, false, true],
      "With CHUNKS_KEPT 3, the fourth scored chunk stays out of the prompt.",
    );
  });

  it("numbers the kept chunks as the prompt numbers them, and marks both chunks of a cited document", () => {
    const view = askView("Who?", asked, settings, indexLine);

    assert.deepEqual(
      view.prompt.map(({ number, searchRank, cited }) => [
        number,
        searchRank,
        cited,
      ]),
      [
        [1, 4, true],
        [2, 2, true],
        [3, 1, false],
      ],
      "The prompt numbers the kept chunks from 1, best first. The answer cites the plan, and both kept chunks of it are the plan.",
    );
  });

  it("marks a night's chunk cited by the millisecond it starts, not the moment printed", () => {
    // Two chunks of one night that start in the same second print alike.
    const sameSecond = { ...atBlinskys, start_ms: 10_400, text: "Toys." };
    const ranked: Ranked[] = [
      { ...sameSecond, score: 0.9 },
      { ...atBlinskys, score: 0.8 },
    ];
    const view = askView(
      "What does Blinsky sell?",
      {
        ...asked,
        citations: [{ night: "barovia-2025-12-01", start_ms: 10_000 }],
        hits: [atBlinskys, sameSecond],
        ranked,
        kept: ranked,
      },
      settings,
      indexLine,
    );

    assert.deepEqual(
      view.prompt.map(({ searchRank, cited }) => [searchRank, cited]),
      [
        [2, false],
        [1, true],
      ],
      "Only the chunk starting at the cited millisecond is cited.",
    );
  });

  it("refuses a run whose reranker scored a chunk search never found", () => {
    const stray: Ranked = { ...inWittine, text: "Not a hit.", score: 0.7 };

    assert.throws(
      () =>
        askView(
          "Who?",
          { ...asked, ranked: [stray], kept: [stray] },
          settings,
          indexLine,
        ),
      /The reranker scored a chunk search never returned: toe-wittine-2025-11-20 at 0:00:05\./,
      "The reranker only sorts search's hits, so a scored chunk missing from them means the run is broken.",
    );
  });

  it("shows no gate before a relevance threshold is set", () => {
    const view = askView("Who?", asked, settings, indexLine);

    assert.equal(view.gate, null, "With no threshold, there's no gate.");
  });

  it("gives the best score against the threshold once one is set", () => {
    const view = askView(
      "Who?",
      asked,
      { ...settings, threshold: 0.0001 },
      indexLine,
    );

    assert.deepEqual(
      view.gate,
      { threshold: 0.0001, best: 0.9, answered: false },
      "The best score, 0.9, passes the gate, so the model answered.",
    );
  });

  it("says the gate answered, cites nothing, and keeps the chunks the prompt would have held", () => {
    const view = askView(
      "What did Madam Eva read in the cards?",
      { ...asked, text: "I don't know.", citations: [], gated: true },
      { ...settings, threshold: 0.95 },
      indexLine,
    );

    assert.deepEqual(
      view.gate,
      { threshold: 0.95, best: 0.9, answered: true },
      "The best score, 0.9, is under the threshold 0.95, so the gate answered.",
    );
    assert.equal(
      view.answer,
      "I don't know.",
      "The answer is the refusal the gate gave, not one from the model.",
    );
    assert.deepEqual(
      view.citations,
      [],
      "The gate answers without the model, so nothing is cited.",
    );
    assert.deepEqual(
      view.prompt.map(({ number, searchRank, cited }) => [
        number,
        searchRank,
        cited,
      ]),
      [
        [1, 4, false],
        [2, 2, false],
        [3, 1, false],
      ],
      "The prompt column keeps the three chunks it would have held, none cited.",
    );
  });
});

// A folder to run the command from: the shipped members file and no index.
function folderWithNoIndex(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), "ask-view-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(path.join(repo, "members.json"), path.join(dir, "members.json"));
  return dir;
}

// Node's flags for the command: the presenter's choices, or the file's own.
const withChoices = (set: boolean) =>
  set ? ["--import", presenterChoices] : [];

// Runs `npm run ask -- <args>` to the end, as the terminal would.
function askCommand(cwd: string, set: boolean, ...args: string[]) {
  return spawnSync(process.execPath, [...withChoices(set), script, ...args], {
    cwd,
    encoding: "utf8",
  });
}

// Runs `ask --view` with the presenter's choices on a port the OS picks,
// waits for the line naming the address, and stops it when the test ends.
async function view(
  t: TestContext,
  cwd: string,
  ...args: string[]
): Promise<{ url: string; output: () => string }> {
  const child = spawn(
    process.execPath,
    [...withChoices(true), script, "--view", ...args],
    { cwd, env: { ...process.env, ASK_PORT: "0" } },
  );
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
      reject(new Error(`ask --view exited ${code}: ${stderr}`)),
    );
  });
}

// The page's data, as its script reads it.
function dataOf(page: string): AskPage {
  const json =
    /<script id="data" type="application\/json">([\s\S]*?)<\/script>/.exec(
      page,
    );
  assert.ok(json, "The page has its data script.");
  return JSON.parse(json[1]) as AskPage;
}

// Asks from the page: what a click on the run button posts.
async function postAsk(
  url: string,
  question: string,
  member: string,
): Promise<AskReply> {
  const response = await fetch(`${url}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, member }),
  });
  assert.equal(response.status, 200, "The view answers every ask it runs.");
  return (await response.json()) as AskReply;
}

describe("npm run ask -- --view", () => {
  it("serves a page listing every member, and says how to stop it", async (t) => {
    const { url, output } = await view(t, folderWithNoIndex(t));

    assert.match(output(), /Ctrl\+C/, "It says how to stop the view.");
    const response = await fetch(url);
    assert.equal(response.status, 200, "The address it prints serves a page.");
    const data = dataOf(await response.text());
    const members = loadMembers(path.join(repo, "members.json"));
    assert.deepEqual(
      data.members,
      [...members].map(([name, allowed]) => ({ name, allowed })),
      "The page offers every member of members.json to ask as.",
    );
    assert.equal(data.question, undefined, "With no question, nothing asks.");
    assert.equal(
      (await fetch(`${url}/nothing`)).status,
      404,
      "Only the page and its asks are served.",
    );
  });

  it("serves the page at a link carrying ?q= and user=", async (t) => {
    const { url } = await view(t, folderWithNoIndex(t));

    const response = await fetch(`${url}/?q=Who&user=katie`);

    assert.equal(
      response.status,
      200,
      "A link with ?q= and user= serves the page, which asks as it opens.",
    );
  });

  it("relays the terminal command's message when the pipeline throws, and prints a line for the ask", async (t) => {
    const cwd = folderWithNoIndex(t);
    const { url, output } = await view(t, cwd);

    const asking = await postAsk(url, "What does Blinsky sell?", "katie");

    const terminal = askCommand(
      cwd,
      true,
      "--user",
      "katie",
      "What does Blinsky sell?",
    );
    assert.equal(terminal.status, 1, "The terminal command fails too.");
    assert.match(
      terminal.stderr,
      /^No index to search yet\./,
      "With no index, ask says how to get one.",
    );
    assert.deepEqual(
      asking,
      { error: terminal.stderr.trim() },
      "The page shows what the terminal would print.",
    );
    assert.match(
      output(),
      /katie asked "What does Blinsky sell\?"/,
      "The terminal keeps a line for each ask.",
    );
  });

  it("carries a question and member holding </script> to the page without ending its data", async (t) => {
    const question = "</script><b>What does Blinsky sell?</b>";
    const member = "</script>katie";

    const { url } = await view(
      t,
      folderWithNoIndex(t),
      "--user",
      member,
      question,
    );

    const page = await (await fetch(url)).text();
    assert.ok(
      !page.includes("</script><b>"),
      "A question holding </script> would end the page's data early.",
    );
    const data = dataOf(page);
    assert.equal(data.question, question, "The page asks it on opening.");
    assert.equal(data.member, member, "The page asks as that member.");
  });

  it("stops before serving, with the terminal's message, while an act choice is unset", () => {
    const cwd = repo;

    const viewed = askCommand(cwd, false, "--view");
    const asked = askCommand(cwd, false, "What does Blinsky sell?");

    assert.equal(viewed.status, 1, "--view fails while a choice is unset.");
    assert.match(
      viewed.stderr,
      /^Pick RETRIEVAL_K in src\/choices\.ts\. Open https:\/\/nstaab1\.github\.io\/roll-for-retrieval\/act-3\.html#step-4, step 4\./,
    );
    assert.equal(
      viewed.stderr,
      asked.stderr,
      "--view names the unset choice as npm run ask does.",
    );
    assert.doesNotMatch(viewed.stdout, /localhost/, "Nothing is served.");
  });
});

describe("npm run ask -- --json", () => {
  it("fails with the terminal's message, printing no view", (t) => {
    const cwd = folderWithNoIndex(t);

    const json = askCommand(cwd, true, "--json", "What does Blinsky sell?");
    const text = askCommand(cwd, true, "What does Blinsky sell?");

    assert.equal(json.status, 1, "--json fails as the text output does.");
    assert.equal(json.stdout, "", "A failed ask prints no view.");
    assert.equal(
      json.stderr,
      text.stderr,
      "--json fails with the text output's message.",
    );
  });
});
