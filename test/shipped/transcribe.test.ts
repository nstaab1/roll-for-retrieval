// `npm run transcribe` refuses a command line it can't run, before any
// transcription. These tests need no key, no network, no models and no clips.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scratch, transcribe } from "../transcribe-cli.ts";

describe("npm run transcribe", () => {
  it("refuses to run without --campaign, and shows the flag", (t) => {
    const { status, stderr } = transcribe(scratch(t), ["windmill.mp3"]);

    assert.equal(status, 1);
    assert.match(stderr, /--campaign/);
    assert.match(stderr, /npm run transcribe -- --campaign/);
  });

  it("refuses a Whisper model the image doesn't have, naming the two it does", (t) => {
    const { status, stderr } = transcribe(scratch(t), [
      "--campaign",
      "barovia",
      "--model",
      "large-v3",
      "windmill.mp3",
    ]);

    assert.equal(status, 1);
    assert.match(stderr, /large-v3.*base\.en and small\.en/);
  });
});
