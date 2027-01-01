// Act 1: add the local transcription call. The explainer page has the code:
// guide/act-1.html
import { spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { whisperModelPath, type WhisperModel } from "./local-models.ts";

// Runs whisper-cli on one clip with a Whisper model from the workshop image,
// and has it write the clip's segments as JSON to `<base>.json`. whisper-cli
// prints each segment as it goes, which is the progress bar.
export function runWhisperCli(
  model: WhisperModel,
  audio: string,
  base: string,
): void {
  throw new Error(
    "Not added yet. Open https://nstaab1.github.io/roll-for-retrieval/act-1.html#step-1, step 1.",
  );
}
