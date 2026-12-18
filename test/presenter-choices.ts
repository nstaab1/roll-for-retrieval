// Loaded with `node --import`, this hands every import of src/choices.ts the
// presenter's choices instead, so a test can run a command as though each
// choice were picked. src/choices.ts stays all null on every checkpoint. A
// command that starts node again with the same flags passes it on.
import { registerHooks } from "node:module";

const choices = new URL("../src/choices.ts", import.meta.url).href;
const presenter = new URL("../src/presenter-choices.ts", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    return resolved.url === choices
      ? { ...resolved, url: presenter }
      : resolved;
  },
});
