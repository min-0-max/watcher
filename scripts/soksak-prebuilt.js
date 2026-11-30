// Packs the built addon of the checkout in the current folder into the prebuilt release file of the soksak fork:
//   node <tools>/scripts/soksak-prebuilt.js <destination>
// The current folder is the checkout of the release tag, which can be older than this script.
// The release file is the package of the source release with build/Release/watcher.node inside it and without the install script,
// so an installation runs no build and needs no build permission: index.js loads ./build/Release/watcher.node when no platform
// package is installed, and the manifest names no platform package. node-addon-api builds the addon and is not a dependency of it.
'use strict';
const {execFileSync} = require('node:child_process');
const {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {tmpdir} = require('node:os');

const root = process.cwd();
const destination = process.argv[2];
if (!destination || process.argv.length !== 3) {
  process.stderr.write('usage: node <tools>/scripts/soksak-prebuilt.js <destination>\n');
  process.exit(2);
}
const addon = join(root, 'build', 'Release', 'watcher.node');
if (!existsSync(addon)) {
  throw new Error(`${addon}: the addon is not built; run npm run build first`);
}
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (manifest.optionalDependencies !== undefined) {
  throw new Error(`package.json: optionalDependencies ${JSON.stringify(manifest.optionalDependencies)} names platform packages, which the prebuilt release does not use`);
}
const work = mkdtempSync(join(tmpdir(), 'soksak-prebuilt-'));
try {
  const folder = join(work, 'package');
  mkdirSync(folder);
  for (const entry of manifest.files) {
    if (entry === 'src' || entry === 'binding.gyp' || entry === 'scripts/build-from-source.js') continue;
    cpSync(join(root, entry), join(folder, entry), {recursive: true});
  }
  mkdirSync(join(folder, 'build', 'Release'), {recursive: true});
  cpSync(addon, join(folder, 'build', 'Release', 'watcher.node'));
  const released = structuredClone(manifest);
  released.files = released.files.filter((entry) => entry !== 'src' && entry !== 'binding.gyp' && entry !== 'scripts/build-from-source.js');
  released.files.push('build/Release/watcher.node');
  released.scripts = {};
  delete released.dependencies['node-addon-api'];
  delete released.devDependencies;
  delete released.husky;
  delete released['lint-staged'];
  delete released.binary;
  released.os = [process.platform];
  released.cpu = [process.arch];
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(released, null, 2)}\n`);
  execFileSync('npm', ['pack', '--pack-destination', work], {cwd: folder, stdio: ['ignore', 'ignore', 'inherit']});
  const packed = join(work, `parcel-watcher-${manifest.version}.tgz`);
  const name = `parcel-watcher-${manifest.version}-${process.platform}-${process.arch}.tgz`;
  mkdirSync(resolve(destination), {recursive: true});
  renameSync(packed, join(resolve(destination), name));
  process.stdout.write(`${join(resolve(destination), name)}\n`);
} finally {
  rmSync(work, {recursive: true, force: true});
}
