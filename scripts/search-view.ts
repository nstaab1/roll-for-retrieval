// The search view: `npm run search -- "<question>" --view` serves one page
// with a lane per night and each hit placed at its moment in that night, so
// you see which nights the nearest chunks come from and where in them.
// Documents have a lane of their own. Clicking a hit shows its whole chunk.
import { readdirSync } from "node:fs";
import path from "node:path";
import { formatMoment } from "../src/citation.ts";
import { transcriptsRoot } from "../src/nights.ts";
import type { Hit } from "../src/store.ts";
import { readMeta } from "../src/transcript.ts";
import { viewPage } from "./view.ts";

// One night's lane: how long the night runs, so a hit sits at its moment, and
// that length as the commands print a moment.
export interface NightLane {
  night: string;
  campaign: string;
  lengthMs: number;
  length: string;
}

// A hit as the page shows it, with its citation written out.
export interface ViewHit extends Hit {
  source: string;
}

// Everything the page shows for one search: the question, the index it
// searched, its hits nearest first, and a lane for every night.
export interface SearchView {
  question: string;
  // The line saying which index was searched and what it was built at.
  indexLine: string;
  hits: ViewHit[];
  nights: NightLane[];
}

// A lane for every night in `dir`, read from its meta file, in natural order
// so toe-wittine-session-10 follows toe-wittine-session-3.
export function nightLanes(dir: string = transcriptsRoot()): NightLane[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".meta.json"))
    .map((file) => {
      const meta = readMeta(path.join(dir, file));
      const lengthMs = Math.round(meta.audioSeconds * 1000);
      return {
        night: file.slice(0, -".meta.json".length),
        campaign: meta.campaign,
        lengthMs,
        length: formatMoment(lengthMs),
      };
    })
    .sort((a, b) => a.night.localeCompare(b.night, "en", { numeric: true }));
}

const template = path.join(import.meta.dirname, "search-view.html");

// The page: the template with the view's data in it.
export function searchViewPage(view: SearchView): string {
  return viewPage(template, view);
}
