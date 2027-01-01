// Act 1: the local transcription call, run through `npm run transcribe`.
// These tests run whisper-cli for real on fifteen seconds of the windmill clip,
// so they need the workshop image's models and the fetched clips, but no key
// and no network. They fail on the starter with the stub's message.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { readCostLog } from "../../src/cost-log.ts";
import { whisperModelPath, whisperModels } from "../../src/local-models.ts";
import {
  readMeta,
  readSegments,
  transcriptPaths,
} from "../../src/transcript.ts";
import { scratch, transcribe } from "../transcribe-cli.ts";
import { cutSeconds, fifteenSecondsOfWindmill } from "../windmill.ts";

describe("local transcription", () => {
  it("writes whisper.cpp's segments and a meta file carrying the campaign, and logs the run at $0", (t) => {
    const dir = scratch(t);
    const audio = path.join(dir, "windmill-fifteen-seconds.mp3");
    fifteenSecondsOfWindmill(audio);

    const { status, stdout, stderr } = transcribe(dir, [
      "--campaign",
      "barovia",
      audio,
    ]);

    assert.equal(status, 0, stderr);
    const paths = transcriptPaths(audio);
    const segments = readSegments(paths.json);
    assert.ok(
      segments.length > 0,
      `whisper-cli wrote no segments to ${paths.json}, for fifteen seconds of speech.`,
    );
    for (const segment of segments) {
      assert.equal(
        typeof segment.text,
        "string",
        "Every segment carries its words as text.",
      );
      assert.ok(
        segment.offsets.to > segment.offsets.from,
        "Every segment ends after it starts.",
      );
      assert.match(
        segment.timestamps.from,
        /^\d\d:\d\d:\d\d,\d\d\d$/,
        "Every segment carries a start time like 00:00:01,240, which Act 4 cites.",
      );
    }
    const meta = readMeta(paths.meta);
    assert.equal(meta.campaign, "barovia", "The meta file names the campaign.");
    assert.equal(meta.source, "windmill-fifteen-seconds.mp3");
    assert.equal(
      meta.model,
      "base.en",
      "base.en runs when --model is left out.",
    );
    assert.ok(
      Math.abs(meta.audioSeconds - cutSeconds) < 0.5,
      `The meta file says ${meta.audioSeconds} s of audio, for a ${cutSeconds} s clip.`,
    );
    assert.ok(meta.wallSeconds > 0, "The meta file times the run.");
    assert.equal(
      meta.segments,
      segments.length,
      "The meta file counts the segments the JSON holds.",
    );
    assert.ok(
      !Number.isNaN(Date.parse(meta.transcribedAt)),
      `The meta file says when it ran, as a date: ${meta.transcribedAt}`,
    );
    const lines = readCostLog(path.join(dir, "cost-log.jsonl"));
    assert.equal(lines.length, 1, "One cost log line per run.");
    const [line] = lines;
    assert.equal(line.stage, "local-transcription");
    assert.equal(line.model, "base.en");
    assert.equal(line.dollars, 0, "A local run costs $0.");
    assert.ok(
      Math.abs(line.audioSeconds! - cutSeconds) < 0.5,
      `The cost log says ${line.audioSeconds} s of audio, for a ${cutSeconds} s clip.`,
    );
    assert.equal(
      line.seconds,
      meta.wallSeconds,
      "The cost log and the meta file carry the same wall seconds.",
    );
    assert.match(stdout, /Wrote .*windmill-fifteen-seconds\.json/);
    assert.match(stdout, /windmill-fifteen-seconds\.meta\.json/);
  });

  it("runs the slower small.en model when asked, and says so in the meta file and the cost log", (t) => {
    const dir = scratch(t);
    const audio = path.join(dir, "windmill-fifteen-seconds.mp3");
    fifteenSecondsOfWindmill(audio);
    // A models folder with only small.en in it, so a run that loads any other
    // model file fails.
    const models = path.join(dir, "models");
    mkdirSync(models);
    symlinkSync(
      whisperModelPath("small.en"),
      path.join(models, whisperModels["small.en"]),
    );

    const { status, stdout, stderr } = transcribe(
      dir,
      ["--campaign", "barovia", "--model", "small.en", audio],
      { WHISPER_MODELS_DIR: models },
    );

    assert.equal(status, 0, stderr);
    assert.equal(
      readMeta(transcriptPaths(audio).meta).model,
      "small.en",
      "The meta file names the model that ran.",
    );
    assert.equal(
      readCostLog(path.join(dir, "cost-log.jsonl"))[0].model,
      "small.en",
      "The cost log names the model that ran.",
    );
    assert.match(stdout, /with small\.en\. About \d+ (s|min)/);
  });
});
