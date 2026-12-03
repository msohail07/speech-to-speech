import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lessons, parseAnswer, lessonInstructions } from '../tutor/lessons.js';

test('prepared examples agree with their mathematical results', () => {
  assert.deepEqual(lessons.find(l => l.id === 'addition').answer, [3 + 1, 2 + 2]);
  assert.deepEqual(lessons.find(l => l.id === 'scaling').answer, [2 * 2, 2 * 1]);
  assert.equal(lessons.find(l => l.id === 'dot').answer, 2 * 1 + 1 * 2);
  assert.equal(2 * lessons.find(l => l.id === 'equation').answer + 3, 11);
});

test('answers accept common vector and scalar notation and reject incorrect inputs', () => {
  assert.equal(parseAnswer('(4, 4)', [4, 4]), true);
  assert.equal(parseAnswer('[4,4]', [4, 4]), true);
  assert.equal(parseAnswer('4 4', [4, 4]), true);
  assert.equal(parseAnswer('(4, 5)', [4, 4]), false);
  assert.equal(parseAnswer('(4, 4]', [4, 4]), false);
  assert.equal(parseAnswer('4', [4, 4]), false);
  assert.equal(parseAnswer('x = 4', 4), true);
  assert.equal(parseAnswer('4', 4), true);
  assert.equal(parseAnswer('4x', 4), false);
  assert.equal(parseAnswer('', 4), false);
});

test('voice context tracks the selected lesson and only visible board steps', () => {
  const item = lessons.find(l => l.id === 'addition');
  assert.match(lessonInstructions(item, 0), /no steps yet/);
  assert.match(lessonInstructions(item, 1), /a = \(3, 2\)/);
  assert.doesNotMatch(lessonInstructions(item, 1), /\(3 \+ 1, 2 \+ 2\)/);
  assert.match(lessonInstructions(lessons.find(l => l.id === 'dot'), 0), /The dot product/);
});
