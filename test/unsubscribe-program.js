// The program of test/unsubscribe.js: 200 rounds of 4 watches at a time, each of which watches a new folder, writes a file into it,
// renames the file and ends the watch at once, so its read of changes is still pending, and then removes the folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const watcher = require('../');

async function watchOnce() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'unsubscribe-'));
  const subscription = await watcher.subscribe(dir, () => {});
  fs.writeFileSync(path.join(dir, 'written'), '{');
  fs.renameSync(path.join(dir, 'written'), path.join(dir, 'renamed'));
  await subscription.unsubscribe();
  fs.rmSync(dir, {recursive: true, force: true});
}

(async () => {
  let ended = 0;
  for (let round = 0; round < 200; round++) {
    await Promise.all([0, 1, 2, 3].map(() => watchOnce()));
    ended += 4;
  }
  console.log(`ended ${ended} watches`);
})();
