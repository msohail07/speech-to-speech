import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMathHTML, formatLivePreview } from '../tutor/math-render.js';
import { BoardScheduler, DEMO_REPLAY_BEATS } from '../tutor/scheduler.js';
import { TUTOR_TOOLS, buildTutorInstructions } from '../tutor/prompts.js';

test('offline math renderer tags individual terms and renders matrices without external CDN', () => {
  const eqHtml = renderMathHTML('3x + 10 = 25');
  assert.match(eqHtml, /data-term="3x"/);
  assert.match(eqHtml, /data-term="\+ 10"/);
  assert.match(eqHtml, /data-term="25"/);

  const matHtml = renderMathHTML('A = [[2, 1], [0, 3]]');
  assert.match(matHtml, /m-matrix/);
  assert.match(matHtml, /m-cell/);

  const preview = formatLivePreview('subtract 5');
  assert.match(preview, /both sides/);
});

test('board scheduler pencils learner steps immediately, settles cleanly, and drops unplayed tutor strokes on barge-in', async () => {
  const sched = new BoardScheduler();

  // Learner line lands immediately in pencilled state
  const line = sched.applyImmediate({
    cmd: 'both_sides',
    author: 'learner',
    operation: 'Add 5 to both sides',
    both_sides_math: '3x + 5 + 5 = 20 + 5',
    result_math: '3x + 10 = 25',
    pencilled: true,
    verdict: 'valid_no_progress',
    mark_term: '+ 10',
  });
  assert.equal(line.pencilled, true);
  assert.equal(line.author, 'learner');
  assert.equal(sched.lines.length, 1);

  // Settle learner line when Pip begins speaking
  assert.equal(sched.settlePendingLearnerLines(), true);
  assert.equal(sched.lines[0].pencilled, false);

  // Schedule two future tutor strokes, then simulate mid-word barge-in!
  sched.schedule({ cmd: 'line', author: 'tutor', math: 'step A' }, 80);
  sched.schedule({ cmd: 'line', author: 'tutor', math: 'step B' }, 160);
  assert.equal(sched.pendingTimers.length, 2);

  const dropped = sched.cancelPending();
  assert.equal(dropped, 2);
  assert.equal(sched.pendingTimers.length, 0);

  // Wait past original schedule time and confirm dropped strokes never ran
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sched.lines.length, 1);

  // Undo learner line works cleanly for mishearing repair
  const undone = sched.applyImmediate({ cmd: 'undo_learner_line' });
  assert.equal(undone.math, '3x + 10 = 25');
  assert.equal(sched.lines.length, 0);
});

test('Qwen tool schemas stay flat and subject-aware prompt reflects mode and SymPy verdicts', () => {
  assert.equal(TUTOR_TOOLS.length, 5);
  for (const t of TUTOR_TOOLS) {
    for (const prop of Object.values(t.parameters.properties)) {
      assert.equal(prop.type, 'string', `Tool ${t.name} must use flat string params for 4B reliability`);
    }
  }

  const explorePrompt = buildTutorInstructions({
    subject: { name: 'Linear Algebra', harness: 'LA harness.' },
    mode: 'explore',
    boardSummary: 'Learner (progress): A = [[2, 1], [0, 3]]',
    lastVerdict: { verdict: 'valid_no_progress', result: '3x + 10 = 25', mark_term: '+ 10' },
  });
  assert.match(explorePrompt, /OPEN CANVAS/);
  assert.match(explorePrompt, /SYMPY-VERIFIED/);
  assert.match(explorePrompt, /\+ 10/);

  assert.ok(DEMO_REPLAY_BEATS.length >= 6);
});
