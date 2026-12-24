import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHtml, tokenize, walk, resources } from '../src/core/html.js';
import { parseCss, cascade } from '../src/core/css.js';
import { layout } from '../src/core/layout.js';

const EXAMPLE = '<!doctype html><html lang="en"><head><title>Example Domain</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{background:#eee;width:60vw;margin:15vh auto;font-family:system-ui,sans-serif}h1{font-size:1.5em}div{opacity:0.8}a:link,a:visited{color:#348}</style><body><div><h1>Example Domain</h1><p>This domain is for use in documentation examples without needing permission.<p><a href="https://iana.org/domains/example">Learn more</a></div></body></html>';
const outline = (root) => { const out = []; walk(root, (n, d) => { if (n.kind === 'element' && n.tag !== '#document') out.push('  '.repeat(d - 1) + n.tag); }); return out.join('\n'); };
/** Half an em per character keeps the numbers easy to check by hand. */
const measure = (text, font) => text.length * parseFloat(/([\d.]+)px/.exec(font)[1]) / 2;

test('builds the tree a browser would, unclosed paragraphs included', () => {
  assert.equal(outline(parseHtml(EXAMPLE).root), ['html', '  head', '    title', '    meta', '    style', '  body', '    div', '      h1', '      p', '      p', '        a'].join('\n'));
});

test('invents html, head and body when a page leaves them out', () => {
  assert.equal(outline(parseHtml('<title>x</title><h1>Hi').root), ['html', '  head', '    title', '  body', '    h1'].join('\n'));
  assert.equal(outline(parseHtml('just words').root), ['html', '  body'].join('\n'));
});

test('list items, table cells and scripts close themselves properly', () => {
  assert.equal(outline(parseHtml('<ul><li>a<li>b<ul><li>c</ul></ul><table><tr><td>1<td>2<tr><td>3</table><script>if (a<b) "</p>"</script>').root),
    ['html', '  body', '    ul', '      li', '      li', '        ul', '          li', '    table', '      tr', '        td', '        td', '      tr', '        td', '    script'].join('\n'));
});

test('tokens cover the source without gaps', () => {
  let at = 0;
  for (const t of tokenize(EXAMPLE)) { assert.equal(t.start, at); at = t.end; }
  assert.equal(at, EXAMPLE.length);
});

test('survives broken markup', () => {
  for (const bad of ['<', '<div', '<a href="x', '<!--', '</', '<p></div></span>', '&#xffffffff;', '<b><i></b></i>', '']) assert.doesNotThrow(() => parseHtml(bad), bad);
});

test('the cascade: specificity beats order, inline beats both, !important beats all', () => {
  const { root } = parseHtml('<p id=a class=b style="font-weight:400">x</p>');
  const styles = cascade(root, ['#a{color:red} .b{color:blue} p{color:green;font-weight:700} p{font-style:italic!important} #a{font-style:normal}']);
  let p; walk(root, (n) => { if (n.tag === 'p') p = n; });
  assert.deepEqual([styles.get(p).color, styles.get(p)['font-weight'], styles.get(p)['font-style']], ['red', '400', 'italic']);
});

test('media queries follow the width', () => {
  const css = '@media (max-width: 700px) { div { width: auto } } @import "x.css"; b { color: red }';
  assert.equal(parseCss(css, { width: 1024, height: 640 }).length, 1);
  assert.equal(parseCss(css, { width: 600, height: 640 }).length, 2);
});

test('lays out example.com: centred column, big heading, link in its own colour', () => {
  const { paints, background, boxes } = layout(parseHtml(EXAMPLE).root, { width: 1000, height: 600, measure });
  assert.equal(background, '#eee');
  assert.equal(boxes[0].x, 200);
  assert.equal(boxes[0].w, 600);
  assert.equal(boxes[0].y, 90);
  const words = paints.filter((p) => p.op === 'text');
  assert.equal(words[0].text, 'Example');
  assert.match(words[0].font, /bold 24px sans-serif/);
  assert.equal(words.at(-1).color, '#348');
  assert.equal(words.at(-1).underline, true);
  assert.equal(words[0].alpha, 0.8);
  assert.ok(words.every((w) => w.x >= 200 && w.x + w.w <= 800.01), 'nothing sticks out');
});

test('finds the files a page still has to fetch', () => {
  const { root } = parseHtml('<link rel=stylesheet href=/a.css><script src=/b.js></script><img src=c.png><img src=c.png><img src="data:x">');
  assert.deepEqual(resources(root).map((r) => r.url), ['/a.css', '/b.js', 'c.png']);
});

test('a table column is as wide as its widest cell, in every row', () => {
  const { root } = parseHtml('<body style="margin:0"><table><tr><td style="padding:0">1.</td><td style="padding:0">short</td></tr><tr><td style="padding:0">10.</td><td style="padding:0">much longer</td></tr><tr><td colspan="2" style="padding:0">x</td></tr></table>');
  const { paints, boxes } = layout(root, { width: 800, height: 100, measure: (t) => t.length * 10 });
  const at = (t) => paints.find((p) => p.text === t).x;
  assert.equal(at('short'), 30);
  assert.equal(at('much'), 30);
  assert.equal(boxes.find((b) => b.node.tag === 'table').w, 30 + 110, 'and the table no wider than it has to be');
});

test('a table that is too narrow keeps its longest words whole', () => {
  const { root } = parseHtml('<body style="margin:0"><table width="100"><tr><td style="padding:0">ab</td><td style="padding:0">some words that wrap</td></tr></table>');
  const { boxes } = layout(root, { width: 800, height: 100, measure: (t) => t.length * 10 });
  const width = (text) => boxes.find((b) => b.node.tag === 'td' && b.node.children[0].text === text).w;
  assert.equal(width('ab'), 20);
  assert.equal(width('some words that wrap'), 80);
});
