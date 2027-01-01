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
  // #region runWhisperCli
  const result = spawnSync(
    "whisper-cli",
    [
      // (1) The model file, then the clip to transcribe. Without -m,
      // whisper-cli looks for a model the image doesn't have.
      "-m",
      whisperModelPath(model),
      "-f",
      audio,
      // (2) One thread per core the codespace has. Fewer threads, slower run.
      "-t",
      String(availableParallelism()),
      // (3) Write the segments, each with its start and end time, as JSON to
      // <base>.json beside the clip. compare reads it there, and Act 2 cleans
      // files of the same shape.
      "-oj",
      "-of",
      base,
      // Print only the segments, as the progress bar.
      "-np",
    ],
    { stdio: ["ignore", "inherit", "pipe"], encoding: "utf8" },
  );
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    throw new Error(
      "whisper-cli not found. Open the repo in its codespace or dev container, where the workshop image has it.",
    );
  }
  if (result.status !== 0) {
    const why = result.stderr.trim().split("\n").at(-1) || "no output";
    throw new Error(
      `whisper-cli failed on ${audio}: ${why}. Run npm run doctor to check the model files.`,
    );
  }
  // #endregion
}
