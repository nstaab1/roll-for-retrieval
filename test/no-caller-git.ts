// Import this first in any test that runs git. Git sets GIT_DIR and its kin
// for the commands it starts, such as a hook or a rebase's `exec`, and they
// beat the folder a command runs in. A test's fixture repos would then write
// into the repo the tests were started from. This takes every GIT_ variable
// out of the test's process, so nothing it runs sees them.

// The folders the caller told git to trust. A container needs them to read a
// repo that another user owns, and they redirect nothing, so they stay.
const trusted: string[] = [];
for (let i = 0; i < Number(process.env.GIT_CONFIG_COUNT ?? 0); i++) {
  if (process.env[`GIT_CONFIG_KEY_${i}`] === "safe.directory") {
    trusted.push(process.env[`GIT_CONFIG_VALUE_${i}`] ?? "");
  }
}

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}

if (trusted.length > 0) {
  process.env.GIT_CONFIG_COUNT = String(trusted.length);
  trusted.forEach((folder, i) => {
    process.env[`GIT_CONFIG_KEY_${i}`] = "safe.directory";
    process.env[`GIT_CONFIG_VALUE_${i}`] = folder;
  });
}
