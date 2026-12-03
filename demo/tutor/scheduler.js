/**
 * Voice-synced Board Command Scheduler & Living Notebook state manager.
 *
 * Implements the 8 board commands from the design doc:
 *   problem, line, both_sides, mark, settle, visual/graph, handle, clear
 * plus undo_learner_line for instant mishearing repair and clean interruption dropping.
 */

import { annotateTerm, escapeHtml, renderMathHTML } from './math-render.js';

let _lineSeq = 1;

export class BoardScheduler {
  /**
   * @param {{
   *   notebookEl: HTMLElement | null,
   *   problemEl: HTMLElement | null,
   *   stage?: { setStage: (s: any) => void },
   *   onEditLine?: (lineId: string, newText: string) => void,
   *   onStateChange?: (lines: any[]) => void,
   * }} opts
   */
  constructor({ notebookEl, problemEl, stage, onEditLine, onStateChange } = {}) {
    this.notebookEl = notebookEl || null;
    this.problemEl = problemEl || null;
    this.stage = stage || null;
    this.onEditLine = onEditLine || (() => {});
    this.onStateChange = onStateChange || (() => {});

    /** @type {Array<any>} */
    this.lines = [];
    /** @type {Array<{id: number, timer: any, cmd: any}>} */
    this.pendingTimers = [];
    this._timerSeq = 1;
    this.lastInterruptedCount = 0;
  }

  /** Clear notebook lines and cancel all pending tutor animations. */
  clear({ keepStage = true } = {}) {
    this.cancelPending();
    this.lines = [];
    if (this.notebookEl) this.notebookEl.replaceChildren();
    if (!keepStage && this.stage) {
      this.stage.setStage({ kind: 'vectors', mode: 'single', title: 'Open Visual Stage', vectors: [{ id: 'v', label: 'v', x: 3, y: 2, color: '#6858d6', draggable: true }] });
    }
    this.onStateChange(this.lines);
  }

  /** Cancel queued unstarted tutor board commands on barge-in / interruption. */
  cancelPending() {
    const dropped = this.pendingTimers.length;
    for (const item of this.pendingTimers) {
      clearTimeout(item.timer);
    }
    this.pendingTimers = [];
    this.lastInterruptedCount = dropped;
    // Finish any currently animating write-on lines cleanly
    if (this.notebookEl) {
      this.notebookEl.querySelectorAll('.nb-line.writing').forEach((el) => el.classList.remove('writing'));
    }
    return dropped;
  }

  /** Execute a board command immediately (e.g. learner's pencilled step appears right away). */
  applyImmediate(cmd) {
    if (!cmd || !cmd.cmd) return null;
    switch (cmd.cmd) {
      case 'clear':
        this.clear({ keepStage: cmd.target === 'notebook' });
        return null;
      case 'problem':
        if (this.problemEl) {
          this.problemEl.innerHTML = renderMathHTML(cmd.math || '');
          this.problemEl.dataset.rawMath = cmd.math || '';
        }
        return null;
      case 'visual':
      case 'graph':
        if (this.stage && cmd.stage) this.stage.setStage(cmd.stage);
        return null;
      case 'undo_learner_line':
        return this._undoLastLearnerLine();
      case 'settle':
        return this.settlePendingLearnerLines(cmd.verdict, cmd.mark_term, cmd.message);
      case 'mark':
        return this._applyMark(cmd.term, cmd.style || 'circle', cmd.lineId);
      case 'both_sides':
        return this._addLine({
          author: cmd.author || 'tutor',
          label: cmd.operation || 'Both sides',
          bothSidesMath: cmd.both_sides_math || '',
          math: cmd.result_math || cmd.math || '',
          pencilled: Boolean(cmd.pencilled),
          verdict: cmd.verdict || 'progress',
          diagnosis: cmd.diagnosis || null,
          markTerm: cmd.mark_term || null,
          message: cmd.message || '',
        });
      case 'line':
      default:
        return this._addLine({
          author: cmd.author || 'tutor',
          label: cmd.label || (cmd.author === 'learner' ? 'You said' : 'Pip'),
          math: cmd.math || '',
          pencilled: Boolean(cmd.pencilled),
          verdict: cmd.verdict || 'progress',
          diagnosis: cmd.diagnosis || null,
          markTerm: cmd.mark_term || null,
          message: cmd.message || '',
        });
    }
  }

  /** Schedule a tutor board action pinned to speech cadence; cancelled cleanly if interrupted. */
  schedule(cmd, delayMs = 0) {
    if (delayMs <= 0) {
      return this.applyImmediate(cmd);
    }
    const id = this._timerSeq++;
    const timer = setTimeout(() => {
      this.pendingTimers = this.pendingTimers.filter((t) => t.id !== id);
      this.applyImmediate(cmd);
    }, delayMs);
    this.pendingTimers.push({ id, timer, cmd });
    return id;
  }

  /** Schedule a batch of commands staggered nicely at speaking pace. */
  scheduleSequence(cmds, { leadMs = 0, stepMs = 420 } = {}) {
    (cmds || []).forEach((cmd, idx) => {
      if (cmd.author === 'learner' && cmd.pencilled) {
        // Learner lines ALWAYS land immediately before tutor speaks!
        this.applyImmediate(cmd);
      } else {
        this.schedule(cmd, leadMs + idx * stepMs);
      }
    });
  }

  /** Settle all pencilled learner lines into solid ink (+ ✓ or gentle amber + hand-drawn circle). */
  settlePendingLearnerLines(overrideVerdict = null, overrideMark = null, overrideMsg = null) {
    let settledAny = false;
    for (const line of this.lines) {
      if (!line.pencilled) continue;
      line.pencilled = false;
      if (overrideVerdict) line.verdict = overrideVerdict;
      if (overrideMark) line.markTerm = overrideMark;
      if (overrideMsg) line.message = overrideMsg;
      settledAny = true;
      this._updateLineElement(line);
      if (line.markTerm) {
        const el = this._findLineElement(line.id);
        if (el) {
          const mathBox = el.querySelector('.nb-math');
          const color = line.verdict === 'wrong' || line.verdict === 'valid_no_progress' ? '#d48216' : '#6858d6';
          setTimeout(() => annotateTerm(mathBox, line.markTerm, 'circle', color), 80);
        }
      }
    }
    if (settledAny) this.onStateChange(this.lines);
    return settledAny;
  }

  _undoLastLearnerLine() {
    for (let i = this.lines.length - 1; i >= 0; i -= 1) {
      if (this.lines[i].author === 'learner') {
        const [removed] = this.lines.splice(i, 1);
        const el = this._findLineElement(removed.id);
        if (el) el.remove();
        this.onStateChange(this.lines);
        return removed;
      }
    }
    return null;
  }

  _addLine(entry) {
    const line = {
      id: `ln_${_lineSeq++}`,
      author: entry.author === 'learner' ? 'learner' : 'tutor',
      label: entry.label || '',
      bothSidesMath: entry.bothSidesMath || '',
      math: entry.math || '',
      pencilled: Boolean(entry.pencilled),
      verdict: entry.verdict || 'progress',
      diagnosis: entry.diagnosis || null,
      markTerm: entry.markTerm || null,
      message: entry.message || '',
    };
    this.lines.push(line);
    this._mountLineElement(line);
    this.onStateChange(this.lines);
    return line;
  }

  _applyMark(term, style = 'circle', lineId = null) {
    if (!this.notebookEl || !term) return false;
    let targetEl = lineId ? this._findLineElement(lineId) : null;
    if (!targetEl && this.lines.length) {
      targetEl = this._findLineElement(this.lines[this.lines.length - 1].id);
    }
    const container = targetEl ? targetEl.querySelector('.nb-math') : this.problemEl;
    if (!container) return false;
    return annotateTerm(container, term, style, '#d48216');
  }

  _findLineElement(id) {
    return this.notebookEl?.querySelector(`[data-line-id="${id}"]`) || null;
  }

  _statusBadgeHtml(line) {
    if (line.pencilled) {
      return '<span class="nb-pill nb-pill-pencil">✎ Listening…</span>';
    }
    if (line.verdict === 'solved') {
      return '<span class="nb-pill nb-pill-solved">✓ Solved</span>';
    }
    if (line.verdict === 'progress') {
      return line.author === 'learner' ? '<span class="nb-pill nb-pill-ok">✓ Nice step</span>' : '';
    }
    if (line.verdict === 'valid_no_progress') {
      return '<span class="nb-pill nb-pill-amber">◎ Balanced · look closely</span>';
    }
    if (line.verdict === 'wrong') {
      return '<span class="nb-pill nb-pill-amber">◎ Look again</span>';
    }
    return '';
  }

  _mountLineElement(line) {
    if (!this.notebookEl) return;
    const row = document.createElement('div');
    row.dataset.lineId = line.id;
    this._populateLineNode(row, line, true);
    this.notebookEl.appendChild(row);
    this.notebookEl.scrollTop = this.notebookEl.scrollHeight;
    // Clear write-on class after stroke settles
    setTimeout(() => row.classList.remove('writing'), 620);
  }

  _updateLineElement(line) {
    const row = this._findLineElement(line.id);
    if (!row) return;
    this._populateLineNode(row, line, false);
  }

  _populateLineNode(row, line, isNew) {
    const stateClass = line.pencilled
      ? 'is-pencilled'
      : line.verdict === 'wrong' || line.verdict === 'valid_no_progress'
        ? 'is-amber'
        : line.verdict === 'solved'
          ? 'is-solved'
          : 'is-solid';
    row.className = `nb-line nb-${line.author} ${stateClass} ${isNew ? 'writing' : 'settling'}`;

    const whoLabel = line.author === 'learner' ? 'You' : 'Pip';
    const editBtn =
      line.author === 'learner'
        ? `<button type="button" class="nb-edit-btn" title="Click to fix if misheard">Edit</button>`
        : '';
    const bothHtml = line.bothSidesMath
      ? `<div class="nb-both-sides">${renderMathHTML(line.bothSidesMath)}</div>`
      : '';
    const noteHtml =
      !line.pencilled && line.message && (line.verdict === 'wrong' || line.verdict === 'valid_no_progress')
        ? `<p class="nb-note">${escapeHtml(line.message)}</p>`
        : '';

    row.innerHTML = `
      <div class="nb-meta">
        <span class="nb-who"><span class="nb-dot"></span>${whoLabel}${line.label ? ` · ${escapeHtml(line.label)}` : ''}</span>
        <div class="nb-meta-right">${this._statusBadgeHtml(line)}${editBtn}</div>
      </div>
      ${bothHtml}
      <div class="nb-math">${renderMathHTML(line.math)}</div>
      ${noteHtml}
    `;

    // Wire inline click-to-edit repair on learner lines!
    const btn = row.querySelector('.nb-edit-btn');
    btn?.addEventListener('click', () => {
      const mathBox = row.querySelector('.nb-math');
      if (!mathBox) return;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'nb-inline-edit';
      input.value = line.math;
      input.setAttribute('aria-label', 'Edit your step');
      mathBox.replaceChildren(input);
      input.focus();
      input.select();
      const commit = () => {
        const nextVal = input.value.trim();
        if (nextVal && nextVal !== line.math) {
          // Remove this line and re-interpret cleanly via callback
          const idx = this.lines.findIndex((l) => l.id === line.id);
          if (idx >= 0) this.lines.splice(idx, 1);
          row.remove();
          this.onEditLine(line.id, nextVal);
        } else {
          this._populateLineNode(row, line, false);
        }
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') this._populateLineNode(row, line, false);
      });
      input.addEventListener('blur', commit);
    });
  }

  /** Serialize current board history cleanly for the LLM prompt. */
  summarizeForPrompt() {
    if (!this.lines.length) return 'No steps written yet.';
    return this.lines
      .slice(-8)
      .map((l) => {
        const who = l.author === 'learner' ? 'Learner' : 'Pip';
        const st = l.pencilled ? 'pencilled' : l.verdict;
        return `${who} (${st}): ${l.math}${l.diagnosis ? ` [diagnosis: ${l.diagnosis}]` : ''}`;
      })
      .join(' | ');
  }
}

/**
 * Built-in scripted playback of the PDF's 90-second demo so anyone can preview all
 * board commands (pencilled learner ink, amber wrong turn + circle, clean barge-in,
 * settled checkmark, and draggable crossing-lines graph) on demand!
 */
export const DEMO_REPLAY_BEATS = [
  {
    delay: 0,
    caption: 'Learner: "Help me solve three x plus five equals twenty."',
    cmd: { cmd: 'problem', math: '3x + 5 = 20', title: 'Live Demo · 3x + 5 = 20', author: 'learner' },
    stage: {
      kind: 'balance',
      title: 'Balance · 3x + 5 = 20',
      lhs: '3x + 5',
      rhs: '20',
      tilt: 0,
    },
  },
  {
    delay: 1400,
    caption: 'Learner says: "Add five to both sides?" (appears immediately in learner teal!)',
    cmd: {
      cmd: 'both_sides',
      author: 'learner',
      operation: 'Add 5 to both sides',
      both_sides_math: '3x + 5 + 5 = 20 + 5',
      result_math: '3x + 10 = 25',
      pencilled: true,
      verdict: 'valid_no_progress',
      mark_term: '+ 10',
      message: 'Both sides stayed balanced, giving 3x + 10 = 25. Look at + 10 — did that get x any closer to being alone?',
    },
  },
  {
    delay: 2800,
    caption: 'Pip circles "+ 10" in gentle amber: "Did that get x any closer to being alone?"',
    cmd: { cmd: 'settle' },
  },
  {
    delay: 4700,
    caption: 'Learner cuts in mid-word: "Oh, subtract five!" (Pip stops immediately)',
    cmd: {
      cmd: 'both_sides',
      author: 'learner',
      operation: 'Subtract 5 from both sides',
      both_sides_math: '3x + 5 − 5 = 20 − 5',
      result_math: '3x = 15',
      pencilled: true,
      verdict: 'progress',
    },
  },
  {
    delay: 5700,
    caption: 'Learner line settles solid with ✓',
    cmd: { cmd: 'settle' },
  },
  {
    delay: 6900,
    caption: 'Learner says: "Divide by three."',
    cmd: {
      cmd: 'both_sides',
      author: 'learner',
      operation: 'Divide both sides by 3',
      both_sides_math: '3x / 3 = 15 / 3',
      result_math: 'x = 5',
      pencilled: true,
      verdict: 'solved',
    },
  },
  {
    delay: 7900,
    caption: 'Solved! Now Pip surfaces the crossing-lines graph (try dragging the teal line!)',
    cmd: { cmd: 'settle' },
    stage: {
      kind: 'lines',
      title: 'Crossing Lines · 3x + 5 = 20',
      subtitle: 'Drag the teal line up to y = 26 and watch x slide to 7!',
      equation: '3x + 5 = 20',
      lines: [
        { id: 'l1', m: 3, b: 5, label: 'y = 3x + 5', color: '#6858d6', draggable: false },
        { id: 'l2', m: 0, b: 20, label: 'y = 20', color: '#0e8a8a', draggable: true },
      ],
      intersection: { x: 5, y: 20 },
      bounds: { xMin: -2, xMax: 10, yMin: -4, yMax: 32 },
    },
  },
];
