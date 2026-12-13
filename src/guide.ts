// Where attendees read the attendee guide, and the address of one of its
// steps. A stub's message and a choice's error print that address, so the
// terminal makes it a link.
import { workshopRepo } from "./clips.ts";

const [owner, name] = workshopRepo.split("/");

// The guide's Pages site, which carries every page by its file name.
export const guideSite = `https://${owner}.github.io/${name}/`;

// The address of step `step` on a guide page, such as `act-2`.
export function stepLink(page: string, step: number): string {
  return `${guideSite}${page}.html#step-${step}`;
}

// What an error says to send the attendee to a step: "Open <address>, step N."
export function openStep(page: string, step: number): string {
  return `Open ${stepLink(page, step)}, step ${step}.`;
}
