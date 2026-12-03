// Study assistant helpers: the safe Markdown parser, plain-text export, the stream splitter and starter questions.
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBlocks, parseInline, tidyPartial, toPlainText } from '../src/assistant/markdown.js';
import { suggestions } from '../src/assistant/prompts.js';
import { ndjsonSplitter } from '../src/lib/ndjson.js';

test('blocks: paragraphs, headings, lists, code, quotes and rules', () => {
  const blocks = parseBlocks([
    '## Recursion', 'A function that **calls itself**.', '', '- base case', '- recursive case', '  that shrinks the problem',
    '', '1. Write the base case', '2. Call yourself', '', '```python', 'def f(n):', '    return 1', '```', '> Tip: draw it', '---',
  ].join('\n'));
  assert.deepEqual(blocks.map(b => b.type), ['h', 'p', 'ul', 'ol', 'code', 'quote', 'hr']);
  assert.equal(blocks[0].text, 'Recursion');
  assert.deepEqual(blocks[2].items, ['base case', 'recursive case that shrinks the problem']);
  assert.equal(blocks[3].start, 1);
  assert.deepEqual([blocks[4].lang, blocks[4].text, blocks[4].open], ['python', 'def f(n):\n    return 1', false]);
});

test('numbered lists keep counting across blank lines; an unfinished code block still renders while streaming', () => {
  const list = parseBlocks('1. One\n\n2. Two\n\n3. Three');
  assert.equal(list.length, 1);
  assert.equal(list[0].items.length, 3);
  const streaming = parseBlocks('Here:\n```js\nconst x = 1');
  assert.deepEqual(streaming.map(b => b.type), ['p', 'code']);
  assert.equal(streaming[1].open, true);
});

test('inline: bold, italic, code and links, without mangling maths or snake_case', () => {
  const nodes = parseInline('Use **base cases**, *always*, `n - 1` and [the docs](https://example.com/a).');
  assert.deepEqual(nodes.map(n => n.type), ['text', 'strong', 'text', 'em', 'text', 'code', 'text', 'link', 'text']);
  assert.equal(nodes[7].href, 'https://example.com/a');
  assert.deepEqual(parseInline('2*3*4 = 24 and my_var_name'), [{ type: 'text', value: '2*3*4 = 24 and my_var_name' }]);
  const bare = parseInline('See https://example.com/page.');
  assert.equal(bare[1].href, 'https://example.com/page');                       // the full stop is not part of the link
});

test('half-streamed markers are hidden until their partner arrives', () => {
  assert.equal(tidyPartial('2. **A base'), '2. A base');
  assert.equal(tidyPartial('Use `fact'), 'Use fact');
  assert.equal(tidyPartial('**done** and `ok`'), '**done** and `ok`');
  assert.equal(tidyPartial('```js\nconst x = `a'), '```js\nconst x = `a');            // inside open code: untouched
});

test('links can only be http or https', () => {
  for (const evil of ['[click](javascript:alert(1))', '[x](data:text/html,hi)', '[x](vbscript:msgbox)']) {
    assert.ok(parseInline(evil).every(node => node.type === 'text'), evil);
  }
});

test('plain-text export for copying and the scratchpad', () => {
  const text = toPlainText('**Steps**\n\n1. Read *chapter 3*\n2. Do `exercise 4`\n\n- see [notes](https://ex.com)');
  assert.equal(text, 'Steps\n\n1. Read chapter 3\n2. Do exercise 4\n\n• see notes (https://ex.com)');
});

test('stream splitter joins lines that arrive in pieces and skips broken ones', () => {
  const split = ndjsonSplitter();
  assert.deepEqual(split.push('{"type":"meta","model":"m"}\n{"type":"del'), [{ type: 'meta', model: 'm' }]);
  assert.deepEqual(split.push('ta","text":"Hi"}\nnot json\n'), [{ type: 'delta', text: 'Hi' }]);
  assert.deepEqual(split.push('{"type":"done"}'), []);
  assert.deepEqual(split.flush(), [{ type: 'done' }]);
});

test('starter questions name the task only when one is shared', () => {
  const withTask = suggestions({ title: 'Debug recursion' });
  assert.equal(withTask.length, 4);
  assert.ok(withTask.every(chip => chip.prompt.includes('“Debug recursion”')));
  const generic = suggestions(null);
  assert.ok(generic.every(chip => !chip.prompt.includes('Debug')));
  assert.ok(generic.some(chip => chip.fill));
});
