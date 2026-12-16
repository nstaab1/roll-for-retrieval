// What the commands share for printing to the terminal: its width, text
// wrapped to fit it, and colour that drops out when the output isn't a
// terminal.
import { styleText } from "node:util";

// The terminal's width in characters, or 100 when the output is piped.
export function terminalColumns(): number {
  return process.stdout.columns || Number(process.env.COLUMNS) || 100;
}

// Breaks text on spaces so no line is wider than `width`, except a single
// word that is.
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Styles text with a colour or weight, such as "dim" or ["bold", "yellow"].
export type Paint = (
  format: Parameters<typeof styleText>[0],
  text: string,
) => string;

// Styles text for stdout. The text stays plain when stdout is piped or
// NO_COLOR is set, so piped output carries no escape codes.
export const paint: Paint = (format, text) =>
  styleText(format, text, { stream: process.stdout });
