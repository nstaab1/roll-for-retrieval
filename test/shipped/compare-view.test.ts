// The compare view lines a clip's local and hosted transcripts up word by
// word and lists the settings each run used. These tests build both from
// hand-written transcripts, so they need no model, no key and no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  runSettings,
  stream,
  type Piece,
  type Setting,
} from "../../scripts/compare-view.ts";
import type { HostedTranscript, Meta, Segment } from "../../src/transcript.ts";

// One segment per entry, each starting `index` × 10 seconds into the clip.
function segments(...texts: string[]): Segment[] {
  return texts.map((text, index) => ({
    timestamps: {
      from: `00:0${Math.floor(index / 6)}:${String((index % 6) * 10).padStart(2, "0")},000`,
      to: "00:00:00,000",
    },
    offsets: { from: index * 10_000, to: (index + 1) * 10_000 },
    text: ` ${text}`,
  }));
}

const forks = (pieces: Piece[]) => pieces.filter((p) => p.kind === "fork");

describe("stream", () => {
  it("shows text both runs heard once, with a marker where each local segment starts", () => {
    const pieces = stream(
      segments("The windmill is on fire.", "Freya runs."),
      "The windmill is on fire. Freya runs.",
    );

    assert.deepEqual(pieces, [
      { kind: "segment", at: "0:00" },
      { kind: "same", words: ["The", "windmill", "is", "on", "fire."] },
      { kind: "segment", at: "0:10" },
      { kind: "same", words: ["Freya", "runs."] },
    ]);
  });

  it("counts a word that differs only in case or punctuation as the same word", () => {
    const pieces = stream(
      segments("the windmill's on fire. Freya, runs"),
      "The windmill’s on fire! Freya runs.",
    );

    assert.deepEqual(forks(pieces), []);
  });

  it("forks where the two runs heard different words, local first", () => {
    const pieces = stream(
      segments("It falls down from the sale. Freya runs."),
      "It falls down from the sail. Freya runs.",
    );

    assert.deepEqual(forks(pieces), [
      { kind: "fork", local: ["sale."], hosted: ["sail."] },
    ]);
  });

  it("forks with an empty side where only one run heard a stretch", () => {
    const pieces = stream(
      segments("Freya runs to the door.", "Morgantha screams.", "It ends."),
      "Freya runs to the door. It ends.",
    );

    assert.deepEqual(forks(pieces), [
      { kind: "fork", local: ["Morgantha", "screams."], hosted: [] },
    ]);
  });

  it("keeps a long dropped stretch whole instead of pairing a stray common word inside it", () => {
    const dropped =
      "Roll for the smite and add the damage dice to the total because the paladin swings the hammer down on the hag";
    const pieces = stream(
      segments("Freya runs to the door.", dropped, "It ends."),
      "Freya runs to the door. the It ends.",
    );

    const found = forks(pieces);
    assert.equal(
      found.length,
      1,
      "A stretch only local heard is one fork, with no stray word of the other run splitting it.",
    );
    assert.equal(
      found[0].kind === "fork" && found[0].local.length,
      22,
      "The fork holds every word of the stretch local heard.",
    );
  });

  it("keeps a three-word coincidence inside one long fork", () => {
    const local = [
      "Roll for damage and add up all the dice. How many did that come to?",
      "Hang on, I need to count them again. Did that include the extra damage?",
      "You think she is basically taking everything from you, your family,",
      "their memories of you. Now you realize that they remember who you are.",
      "In her final moment, what do you say to her?",
    ].join(" ");
    const hosted =
      "You have advantage. She is basically considered restrained. Okay.";

    assert.deepEqual(
      forks(stream(segments(local), hosted)),
      [{ kind: "fork", local: local.split(" "), hosted: hosted.split(" ") }],
      'The two runs heard "she is basically" in different sentences. The whole stretch belongs in one box.',
    );
  });

  it("keeps a shared phrase beside a small correction after a long gap", () => {
    const pieces = stream(
      segments(
        "Roll for damage and add up all the dice. ".repeat(4) +
          "Your weapon is silver.",
      ),
      "Your weapon is steel.",
    );

    assert.deepEqual(
      pieces.filter((piece) => piece.kind === "same"),
      [{ kind: "same", words: ["Your", "weapon", "is"] }],
      'The runs agree on "Your weapon is" before they differ on the last word.',
    );
  });

  it("loses no word from either side", () => {
    const local = segments(
      "So Freya, the totem shatters.",
      "It falls to the ground from the sale.",
      "Roll for initiative.",
    );
    const hosted =
      "So, Freya, the totem shatters! It falls — down from the sail. Roll initiative, everyone.";

    const pieces = stream(local, hosted);

    const localWords: string[] = [];
    const hostedWords: string[] = [];
    for (const p of pieces) {
      if (p.kind === "same") {
        localWords.push(...p.words);
        hostedWords.push(...p.words);
      }
      if (p.kind === "fork") {
        localWords.push(...p.local);
        hostedWords.push(...p.hosted);
      }
    }
    // Words as the alignment compares them: no case, no punctuation, and a
    // dash on its own is no word.
    const keys = (words: string[]) =>
      words
        .map((w) => w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""))
        .filter(Boolean);
    assert.deepEqual(
      keys(localWords),
      keys(local.flatMap((s) => s.text.split(/\s+/))),
      "Every word local heard appears once, in order.",
    );
    assert.deepEqual(
      keys(hostedWords),
      keys(hosted.split(/\s+/)),
      "Every word hosted heard appears once, in order.",
    );
  });

  it("refuses transcripts as long as a whole night, saying it lines up a clip", () => {
    const night = Array.from({ length: 5000 }, (_, i) => `word${i}`).join(" ");

    assert.throws(
      () => stream(segments(night), night),
      /lines up an Act 1 clip.*5000 and 5000 words/,
    );
  });
});

const meta: Meta = {
  campaign: "barovia",
  source: "windmill.mp3",
  model: "base.en",
  audioSeconds: 600,
  wallSeconds: 123,
  segments: 2,
  transcribedAt: "2026-01-12T14:30:00.000Z",
};

const hosted: HostedTranscript = {
  source: "windmill.mp3",
  model: "openai/gpt-transcribe",
  audioSeconds: 600,
  wallSeconds: 12.4,
  dollars: 0.045,
  text: "The windmill's on fire!",
};

const byName = (settings: Setting[], name: string) => {
  const found = settings.find((s) => s.name === name);
  assert.ok(found, `no ${name} setting in ${JSON.stringify(settings)}`);
  return found;
};

describe("runSettings", () => {
  it("reads the local run's model, language and translate from its files", () => {
    const { local } = runSettings(meta, hosted, {
      model: "/opt/whisper/models/ggml-base.en-q5_1.bin",
      language: "en",
      translate: false,
    });

    assert.deepEqual(
      ["model", "weights", "language", "translate"].map((name) => {
        const { value, recorded } = byName(local, name);
        return [name, value, recorded];
      }),
      [
        ["model", "base.en", true],
        ["weights", "ggml-base.en-q5_1.bin", true],
        ["language", "en", true],
        ["translate", "false", true],
      ],
    );
  });

  it("tags the settings no file records as not in file", () => {
    const { local, hosted: hostedSide } = runSettings(meta, hosted, undefined);

    assert.equal(byName(local, "temperature").recorded, false);
    assert.equal(byName(local, "threads").recorded, false);
    assert.equal(byName(local, "language").recorded, false);
    assert.equal(byName(hostedSide, "model").value, "openai/gpt-transcribe");
    assert.equal(byName(hostedSide, "model").recorded, true);
    for (const name of ["language", "prompt", "temperature"]) {
      assert.equal(byName(hostedSide, name).value, "not sent");
      assert.equal(byName(hostedSide, name).recorded, false);
    }
  });

  it("gives every setting a one-line explanation", () => {
    const { local, hosted: hostedSide } = runSettings(meta, hosted, undefined);

    for (const setting of [...local, ...hostedSide]) {
      assert.ok(
        setting.why.length > 20,
        `The ${setting.name} setting needs a sentence saying what it does.`,
      );
      assert.ok(
        !setting.why.includes("\n"),
        `The ${setting.name} setting's explanation fits on one line.`,
      );
    }
  });
});
