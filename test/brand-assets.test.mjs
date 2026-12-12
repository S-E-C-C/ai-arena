// SECC brand v1 (2026-12-12; docs/brand-tokens.md "Decisions (brand v1)"): the header mark and the favicon are the
// same bytes on secc.dev, Portfolio, StarLedger and AI Arena. Each repository carries its own copy, so each pins its
// copy to the shared digests: an edited, re-exported or re-minified file must not pass for the shared one.
// A new version is a new file name (secc-mark.v2.svg) and a deliberate edit of the digests here.
// Zero-dep node:test (picked up by `node --test test/*.test.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const MARK = 'assets/brand/secc-mark.v1.svg';
const BRAND_V1 = [
  [MARK, 402, '45dc58a289162926c99b64970d100f37c2a4dde4add5ef1098744f1927c84720'],
  ['assets/favicon.svg', 349, '2b9c9617c91d5e74948d1408d4851c9146d5edb88ec90f9de17f37a7cbb81b96'],
];

for (const [file, size, digest] of BRAND_V1) {
  test(`BV1-1: ${file} is the shared brand v1 file, byte for byte (${size} B)`, () => {
    const buf = read(file);
    assert.equal(buf.length, size, `${file}: size`);
    assert.equal(sha256(buf), digest, `${file}: sha256`);
  });
}

test('BV1-2: the shared files are plain drawings — svg / rect / path, nothing that runs, loads or records', () => {
  for (const [file] of BRAND_V1) {
    const src = read(file).toString('utf8');
    assert.deepEqual(src.match(/<[a-zA-Z][\w:-]*/g), ['<svg', '<rect', '<path'], `${file}: elements`);
    assert.doesNotMatch(src, /<script|<style|<image|<text|<metadata|<foreignObject|href|url\(|\son[a-z]+\s*=/i, `${file}: forbidden content`);
  }
});

// Both shells draw the mark the same way: one decorative image of the in-tree file (relative, so it resolves under the
// Pages project path), its size on the element, and no text mark left beside it.
const brandOf = (html) => (/<div class="brand">([\s\S]*?)<\/div>/.exec(html) ?? [])[1] ?? '';
const attr = (tag, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) ?? [])[1] ?? null;
const drawsTheMark = (html) => {
  const brand = brandOf(html), imgs = brand.match(/<img\b[^>]*>/g) ?? [];
  return imgs.length === 1 && /\bbrand__mark\b/.test(attr(imgs[0], 'class') ?? '') && attr(imgs[0], 'src') === MARK
    && attr(imgs[0], 'width') === '30' && attr(imgs[0], 'height') === '27' && attr(imgs[0], 'alt') === '' && !/&gt;_|>_</.test(brand);
};

for (const page of ['index.html', 'overview.html']) {
  test(`BV1-3: ${page} draws the header mark as <img class="brand__mark" src="${MARK}" width="30" height="27" alt="">`, () => {
    assert.equal(drawsTheMark(read(page).toString('utf8')), true);
  });
}

test('BV1-4 (negative controls): a changed byte, a missing alt, a wrong size and the old text mark are each caught', () => {
  const [, , digest] = BRAND_V1[0];
  assert.notEqual(sha256(Buffer.concat([read(MARK), Buffer.from(' ')])), digest);
  const html = read('index.html').toString('utf8');
  assert.equal(drawsTheMark(html), true);
  const inMark = (from, to) => html.replace(/<img class="brand__mark"[^>]*>/, (tag) => tag.replace(from, to));   // the tag itself: the comment above it says alt="" too
  assert.notEqual(inMark(' alt=""', ''), html);
  assert.equal(drawsTheMark(inMark(' alt=""', '')), false, 'a mark without alt=""');
  assert.equal(drawsTheMark(inMark('width="30"', 'width="37"')), false, 'a mark at another size');
  assert.equal(drawsTheMark(html.replace(/<img class="brand__mark"[^>]*>/, '<span class="brand__mark" aria-hidden="true">&gt;_</span>')), false, 'the old text mark');
});
