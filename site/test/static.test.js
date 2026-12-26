import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERRORS, SELECTORS, TRANSFER_TOPIC } from '../js/codec.js';

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(site, path), 'utf8');
const served = readdirSync(site, { recursive: true })
  .filter((path) => statSync(join(site, path)).isFile() && !path.startsWith('test'));

// Keccak-256, so the selectors can be derived here without a dependency.
function keccak256(input) {
  const MASK = (1n << 64n) - 1n;
  const rotl = (x, n) => (n === 0n ? x : ((x << n) | (x >> (64n - n))) & MASK);
  const s = new Array(25).fill(0n);
  const bytes = [...new TextEncoder().encode(input), 1];
  while (bytes.length % 136) bytes.push(0);
  bytes[bytes.length - 1] |= 0x80;
  for (let block = 0; block < bytes.length; block += 136) {
    for (let i = 0; i < 136; i++) s[i >> 3] ^= BigInt(bytes[block + i]) << BigInt(8 * (i % 8));
    let lfsr = 1;
    for (let round = 0; round < 24; round++) {
      const c = [0, 1, 2, 3, 4].map((x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
      for (let i = 0; i < 25; i++) s[i] ^= c[(i + 4) % 5] ^ rotl(c[(i + 1) % 5], 1n);
      let [x, y, current] = [1, 0, s[1]];
      for (let t = 1; t <= 24; t++) {
        [x, y] = [y, (2 * x + 3 * y) % 5];
        const next = s[x + 5 * y];
        s[x + 5 * y] = rotl(current, BigInt(((t * (t + 1)) / 2) % 64));
        current = next;
      }
      for (let row = 0; row < 25; row += 5) {
        const r = s.slice(row, row + 5);
        for (let i = 0; i < 5; i++) s[row + i] = r[i] ^ (~r[(i + 1) % 5] & MASK & r[(i + 2) % 5]);
      }
      for (let j = 0; j < 7; j++) {
        if (lfsr & 1) s[0] ^= 1n << BigInt(2 ** j - 1);
        lfsr = (lfsr << 1) ^ (lfsr & 0x80 ? 0x171 : 0);
      }
    }
  }
  return '0x' + s.slice(0, 4).map((lane) => Buffer.from(lane.toString(16).padStart(16, '0'), 'hex').reverse().toString('hex')).join('');
}

test('selectors, errors and the Transfer topic match abi/PST.json', () => {
  assert.equal(keccak256(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  const signatures = (type) => Object.fromEntries(JSON.parse(read('abi/PST.json'))
    .filter((entry) => entry.type === type)
    .map((entry) => [entry.name, keccak256(`${entry.name}(${entry.inputs.map((i) => i.type).join(',')})`)]));
  const functions = signatures('function');
  for (const [name, selector] of Object.entries(SELECTORS)) assert.equal(functions[name]?.slice(0, 10), selector, name);
  const errors = signatures('error');
  for (const [selector, name] of Object.entries(ERRORS)) assert.equal(errors[name]?.slice(0, 10), selector, name);
  assert.equal(signatures('event').Transfer, TRANSFER_TOPIC);
});

// Every place HTML, CSS or a module can name a resource.
function references(path) {
  const source = read(path);
  const patterns = {
    '.html': [/\b(?:src|href|srcset|poster|data|action)\s*=\s*"([^"]*)"/g],
    '.css': [/url\(\s*["']?([^"')]+)/g, /@import\s+["']([^"']+)/g],
    '.js': [/\bfrom\s*'([^']+)'/g, /\bimport\s*\(?\s*'([^']+)'/g, /\bfetch\(\s*'([^']+)'/g],
    '.svg': [/href\s*=\s*"([^"]*)"/g, /url\(([^)]+)\)/g],
  }[extname(path)] ?? [];
  return patterns.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[1]));
}

test('every resource is relative, stays in the folder and exists', () => {
  let found = 0;
  for (const path of served) {
    for (const reference of references(path)) {
      found++;
      assert.match(reference, /^\.\.?\//, `${path}: ${reference}`);
      // The page's own fetch resolves against index.html, module imports against the module.
      const base = reference.endsWith('.json') ? '.' : dirname(path);
      const target = resolve(site, base, reference);
      assert.ok(!relative(site, target).startsWith('..'), `${path}: ${reference} leaves the folder`);
      assert.ok(existsSync(target), `${path}: ${reference} is missing`);
    }
  }
  assert.ok(found >= 10, `only ${found} references found`);
});

test('the only other origin named is the Etherscan link, and nothing loads from it', () => {
  for (const path of served.filter((p) => extname(p) !== '.md')) {
    const urls = (read(path).match(/\b(?:https?|wss?|ipfs):\/\/[^\s"'`<]+|["'(]\/\/[^\s"'`<]+/g) ?? [])
      .filter((url) => url !== 'http://www.w3.org/2000/svg');
    assert.deepEqual(urls, path === join('js', 'config.js') ? ['https://sepolia.etherscan.io'] : [], path);
  }
  const uses = served.filter((p) => extname(p) === '.js' && /\bEXPLORER\b/.test(read(p)));
  assert.deepEqual(uses.sort(), [join('js', 'config.js'), join('js', 'view.js')]);
  assert.doesNotMatch(served.filter((p) => extname(p) === '.js').map(read).join('\n'), /XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts/);
  assert.match(read('index.html'), /Content-Security-Policy" content="default-src 'none'; script-src 'self'/);
});

test('no build step and no package manifest', () => {
  assert.ok(!existsSync(join(site, 'package.json')) && !existsSync(join(site, 'node_modules')));
});

test('the page states the terms', () => {
  const text = read('index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const phrase of [
    /Sepolia testnet/, /One available place/, /next place in claim order/, /No tile is reserved/,
    /One free claim per allowlisted address, plus gas/, /\$PLACE = 1/, /not tied to any launchpad token/,
    /2% marketplace royalty/, /Voluntary/, /no tax on transfers and no royalty on the claim/,
    /Shape pieces carry empty words/, /published label alone/, /No expanded words have been verified/,
  ]) assert.match(text, phrase);
});
