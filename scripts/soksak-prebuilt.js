// Makes the prebuilt release file of the soksak fork from the checkout of a release tag in the current folder, which can be older
// than this script:
//   node <tools>/scripts/soksak-prebuilt.js platform <destination>
//     puts the platform package of the built addon of this machine, @parcel/watcher-<platform>-<arch>[-glibc], into
//     <destination>/<name of the package>, as the platform packages of the upstream releases hold it (main watcher.node);
//   node <tools>/scripts/soksak-prebuilt.js pack <folder of platform packages> <destination>
//     packs parcel-watcher-<version>-prebuilt.tgz: the package of the release without its source and install script, which holds
//     each platform package at node_modules/@parcel/<name> and lists it in bundleDependencies.
// index.js of the upstream package requires @parcel/watcher-<platform>-<arch>[-<libc>] first, which resolves to the held platform
// package, so an installation runs no build, needs no build permission and names no package by an address.
'use strict';
const {execFileSync} = require('node:child_process');
const {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} = require('node:fs');
const {dirname, join, resolve} = require('node:path');
const {tmpdir} = require('node:os');

const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const [mode, ...rest] = process.argv.slice(2);
const SOURCE_FILES = new Set(['src', 'binding.gyp', 'scripts/build-from-source.js']);

function usage() {
  process.stderr.write('usage: node <tools>/scripts/soksak-prebuilt.js platform <destination>\n       node <tools>/scripts/soksak-prebuilt.js pack <folder of platform packages> <destination>\n');
  process.exit(2);
}

/** The platform package name of this machine, as index.js of the upstream package requires it. */
function platformName() {
  let name = `watcher-${process.platform}-${process.arch}`;
  if (process.platform === 'linux') {
    const {MUSL, familySync} = require(require.resolve('detect-libc', {paths: [root]}));
    name += familySync() === MUSL ? '-musl' : '-glibc';
  }
  return name;
}

function platform(destination) {
  const addon = join(root, 'build', 'Release', 'watcher.node');
  if (!existsSync(addon)) {
    throw new Error(`${addon}: the addon is not built; run npm run build first`);
  }
  const name = platformName();
  const folder = join(resolve(destination), name);
  mkdirSync(folder, {recursive: true});
  cpSync(addon, join(folder, 'watcher.node'));
  const platformManifest = {
    name: `@parcel/${name}`,
    version: manifest.version,
    main: 'watcher.node',
    files: ['watcher.node'],
    license: manifest.license,
    repository: manifest.repository,
    os: [process.platform],
    cpu: [process.arch],
  };
  if (process.platform === 'linux') {
    platformManifest.libc = [name.endsWith('-musl') ? 'musl' : 'glibc'];
  }
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(platformManifest, null, 2)}\n`);
  cpSync(join(root, 'LICENSE'), join(folder, 'LICENSE'));
  process.stdout.write(`${folder}\n`);
}

/**
 * The command that runs npm: npm itself, or on Windows node with the npm-cli.js that the Node installation holds next to node.exe,
 * because npm is a .cmd file there, which execFileSync does not start without a shell.
 */
function npmCommand() {
  if (process.platform !== 'win32') {
    return ['npm', []];
  }
  const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!existsSync(cli)) {
    throw new Error(`${cli}: the npm of this Node installation is not there`);
  }
  return [process.execPath, [cli]];
}

function pack(platforms, destination) {
  if (manifest.optionalDependencies !== undefined) {
    throw new Error(`package.json: optionalDependencies ${JSON.stringify(manifest.optionalDependencies)} names registry platform packages, which the prebuilt release holds itself`);
  }
  const names = readdirSync(platforms).filter((name) => name.startsWith('watcher-')).sort();
  if (names.length === 0) {
    throw new Error(`${platforms}: no platform package`);
  }
  const work = mkdtempSync(join(tmpdir(), 'soksak-prebuilt-'));
  try {
    const folder = join(work, 'package');
    mkdirSync(folder);
    const released = structuredClone(manifest);
    released.files = manifest.files.filter((entry) => !SOURCE_FILES.has(entry));
    for (const entry of released.files) {
      cpSync(join(root, entry), join(folder, entry), {recursive: true});
    }
    released.optionalDependencies = {};
    for (const name of names) {
      const held = JSON.parse(readFileSync(join(platforms, name, 'package.json'), 'utf8'));
      if (held.name !== `@parcel/${name}` || held.version !== manifest.version) {
        throw new Error(`${join(platforms, name)}: the platform package is ${held.name}@${held.version}, not @parcel/${name}@${manifest.version}`);
      }
      cpSync(join(platforms, name), join(folder, 'node_modules', '@parcel', name), {recursive: true});
      released.optionalDependencies[held.name] = held.version;
    }
    released.bundleDependencies = Object.keys(released.optionalDependencies);
    released.scripts = {};
    delete released.dependencies['node-addon-api'];
    delete released.devDependencies;
    delete released.husky;
    delete released['lint-staged'];
    delete released.binary;
    writeFileSync(join(folder, 'package.json'), `${JSON.stringify(released, null, 2)}\n`);
    const [npm, npmArguments] = npmCommand();
    execFileSync(npm, [...npmArguments, 'pack', '--pack-destination', work], {cwd: folder, stdio: ['ignore', 'ignore', 'inherit']});
    const target = join(resolve(destination), `parcel-watcher-${manifest.version}-prebuilt.tgz`);
    mkdirSync(resolve(destination), {recursive: true});
    // A copy, not a rename: the temporary folder can be on another file system or drive than the destination.
    cpSync(join(work, `parcel-watcher-${manifest.version}.tgz`), target);
    process.stdout.write(`${target}\n`);
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
}

if (mode === 'platform' && rest.length === 1) {
  platform(rest[0]);
} else if (mode === 'pack' && rest.length === 2) {
  pack(resolve(rest[0]), rest[1]);
} else {
  usage();
}
