// The ask view: `npm run ask -- --view` serves one page where you type a
// question, pick a member to ask as, and run it. Each ask runs
// `npm run ask -- --json` in a fresh process, so the page always runs your
// code and src/choices.ts as they are now, and costs what one `npm run ask`
// costs.
import { execFile } from "node:child_process";
import path from "node:path";
import { loadMembers, membersPath } from "../src/members.ts";
import type { AskView } from "./ask.ts";
import { askViewPort, serveView, viewPage } from "./view.ts";

// A member the page offers to ask as, with the visibilities members.json
// gives them.
export interface Member {
  name: string;
  allowed: string[];
}

// The question to ask as the page opens, and the member to ask it as, when
// the command names them.
export interface Opening {
  question?: string;
  member?: string;
}

// What the page carries: every member, and what to ask as it opens.
export interface AskPage extends Opening {
  members: Member[];
}

// What one ask from the page comes back with: the view's data, or the message
// the terminal command would print.
export type AskReply = { view: AskView } | { error: string };

const template = path.join(import.meta.dirname, "ask-view.html");
const askCommand = path.join(import.meta.dirname, "ask.ts");

// The page: the template with its data in it.
export function askViewPage(page: AskPage): string {
  return viewPage(template, page);
}

// Every member of members.json, in the file's order.
function everyMember(): Member[] {
  return [...loadMembers(membersPath())].map(([name, allowed]) => ({
    name,
    allowed: [...allowed],
  }));
}

// Runs `npm run ask -- --json` in a fresh process. Node caches what it
// imports, so asking in this process would keep running the code and choices
// the view started with. Node's own flags pass on with it.
function askAfresh(question: string, member: string | undefined) {
  const args = [
    ...process.execArgv,
    askCommand,
    "--json",
    ...(member === undefined ? [] : [`--user=${member}`]),
    "--",
    question,
  ];
  return new Promise<AskReply>((resolve) => {
    execFile(
      process.execPath,
      args,
      { maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          resolve({ error: stderr.trim() || error.message });
          return;
        }
        try {
          resolve({ view: JSON.parse(stdout) as AskView });
        } catch {
          resolve({ error: `npm run ask printed no view: ${stdout.trim()}` });
        }
      },
    );
  });
}

// One ask from the page, and a line for it in the terminal: who asked what,
// and how many citations came back, or that the gate answered, or why it
// failed.
async function askFromPage(body: unknown): Promise<AskReply> {
  const { question, member } = (body ?? {}) as Record<string, unknown>;
  if (typeof question !== "string" || question.trim() === "") {
    return { error: "Type a question to ask." };
  }
  const asker =
    typeof member === "string" && member !== "" ? member : undefined;
  const reply = await askAfresh(question.trim(), asker);
  const outcome =
    "error" in reply
      ? `failed. ${reply.error.split("\n")[0]}`
      : reply.view.gate?.answered
        ? "the relevance gate answered."
        : `${reply.view.citations.length} cited.`;
  console.log(`${asker ?? "nobody"} asked "${question.trim()}": ${outcome}`);
  return reply;
}

// Serves the ask view until Ctrl+C, asking `question` as the page opens when
// the command names one.
export async function serveAskView(opening: Opening): Promise<void> {
  const page = askViewPage({ members: everyMember(), ...opening });
  const port = await serveView(
    page,
    Number(process.env.ASK_PORT ?? askViewPort),
    { views: "ask view", ask: askFromPage },
  );
  console.log(
    `The ask view is at http://localhost:${port}. Press Ctrl+C to stop it.`,
  );
}
