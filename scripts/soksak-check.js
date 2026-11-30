// Checks an installed release of this fork: node scripts/soksak-check.js <project folder that installed it>.
// Each of 20 rounds subscribes to a new folder, creates a file in it, removes the watched folder while the watch runs and ends the
// watch (parcel-bundler/watcher#271); a round fails when the watch reports no create of the file or the process ends.
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const watcher = require(require.resolve("@parcel/watcher", { paths: [process.argv[2]] }));

(async () => {
  for (let round = 0; round < 20; round += 1) {
    const folder = mkdtempSync(join(tmpdir(), "watcher-check-"));
    const events = [];
    const subscription = await watcher.subscribe(folder, (error, batch) => {
      if (error) throw error;
      events.push(...batch);
    });
    writeFileSync(join(folder, "file.txt"), "x");
    await new Promise((resolve) => setTimeout(resolve, 300));
    rmSync(folder, { recursive: true, force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await subscription.unsubscribe();
    if (!events.some((event) => event.type === "create" && event.path.endsWith("file.txt"))) {
      throw new Error(`round ${round}: the watch reported no create of file.txt: ${JSON.stringify(events)}`);
    }
  }
  console.log("20 rounds: each watch reported the create and ended after the removal of its root");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
