// Run with `node --test test/unsubscribe.js`: the mocha 9 of this package does not start on Node 26, whose yargs it cannot load.
const assert = require('assert');
const {spawnSync} = require('child_process');
const path = require('path');
const test = require('node:test');

// A watch that ends while its read of changes is pending, right after a change of its folder, must not let the process touch the
// memory of the ended watch. The program runs in a process of its own, so a crash of that process fails this test with its exit
// status instead of ending the test run.
test('watches whose reads are pending end without a crash', {timeout: 120000}, () => {
  const program = path.join(__dirname, 'unsubscribe-program.js');
  const result = spawnSync(process.execPath, [program], {encoding: 'utf8'});
  assert.equal(
    result.status,
    0,
    `the program ended with status ${result.status} and signal ${result.signal}: ${result.stdout}${result.stderr}`,
  );
  assert.equal(result.stdout, 'ended 800 watches\n');
});
