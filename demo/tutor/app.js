/**
 * Orbit · Intelligent Local Voice + Living Math Board App Controller.
 *
 * Connects:
 *  - Multi-subject Curriculum (Linear Algebra 24 lessons, Algebra 6 lessons, Calculus 3 lessons) + 5 Mastery Stars
 *  - "Just Talk · Open Canvas" Free Explore mode powered by Qwen + SymPy + live interactive visuals
 *  - Instant learner-ink board updates (<50ms via /api/tutor/interpret-step) in pencilled -> settled lifecycle
 *  - 6 Interactive 60fps SVG Visualizers (vectors, draggable crossing lines, 2D matrix warp, matrix calc, balance, curve)
 *  - Local Realtime Voice (Parakeet STT + Qwen3.5-4B + Kokoro TTS) with barge-in cancellation, Hold-to-Talk & silence nudge
 */

import { S2sRealtimeClient } from '../s2s-realtime-client.js';
import { formatLivePreview, renderMathHTML } from './math-render.js';
import { TUTOR_TOOLS, buildTutorInstructions } from './prompts.js';
import { BoardScheduler, DEMO_REPLAY_BEATS } from './scheduler.js';
import { InteractiveStage } from './stage.js';

const $ = (s) => document.querySelector(s);

const VOICE_STATES = {
  connecting: 'Connecting to Pip…',
  connected: 'Listening',
  'user-speaking': 'Listening to you',
  processing: 'Thinking…',
  'ai-speaking': 'Pip is talking',
  closed: 'Ready when you are',
  error: 'Voice server offline',
};

const appState = {
  subjects: [],
  levelsMeta: [],
  progress: { lessons: {}, total_stars: 0, solo_count: 0 },
  subjectId: 'linear_algebra',
  mode: 'guided', // 'guided' | 'explore'
  lessonId: 'la_vector_addition',
  level: 1,
  problem: null,
  currentEquation: '',
  usingAltStage: false,
  hintRung: 0,
  hintsUsed: 0,
  revealedSteps: 0,
  lastVerdict: null,
  openUnits: new Set(['la_u1', 'alg_u1', 'calc_u1']),
  demoTimers: [],
};

// Voice state
let client = null;
let micStream = null;
let muted = false;
let connecting = false;
let pushToTalk = false;
let spaceHeld = false;
let silenceNudgeTimer = 0;
let lastSpeechEndTs = 0;
const transcriptNodes = new Map();

// Interactive Stage & Board Scheduler
const stage = new InteractiveStage($('#stage-host'), {
  onInteraction: (detail) => handleStageInteraction(detail),
});

const scheduler = new BoardScheduler({
  notebookEl: $('#notebook-lines'),
  problemEl: $('#problem'),
  stage,
  onEditLine: (_lineId, newText) => {
    void submitLearnerStep(newText, { source: 'edit' });
  },
  onStateChange: (lines) => {
    $('#notebook-empty')?.classList.toggle('hidden', lines.length > 0);
    syncVoiceSession();
  },
});

// ── API Helpers ───────────────────────────────────────────────────────────

async function apiGet(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} failed (${res.status})`);
  return res.json();
}

async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} failed (${res.status})`);
  return res.json();
}

function currentSubject() {
  return appState.subjects.find((s) => s.id === appState.subjectId) || appState.subjects[0] || null;
}

// ── Caption & Toast Helpers ──────────────────────────────────────────────

function setCaption(state, text) {
  const light = $('#caption-light');
  const label = $('#caption-state');
  const body = $('#caption-text');
  light.className = 'caption-light';
  if (state === 'listening') {
    light.classList.add('listening');
    label.textContent = 'Listening';
  } else if (state === 'thinking') {
    light.classList.add('thinking');
    label.textContent = 'Thinking';
  } else if (state === 'speaking') {
    light.classList.add('speaking');
    label.textContent = 'Pip';
  } else {
    label.textContent = 'Ready';
  }
  if (text !== undefined) body.textContent = text;
}

let toastTimer = 0;
function showStageToast(text) {
  const el = $('#stage-toast');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

// ── Sidebar: Subject Tabs, Mastery Progress, Unit Accordions ─────────────

function renderSubjects() {
  const host = $('#subject-switcher');
  host.replaceChildren();
  for (const subj of appState.subjects) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.className = `subject-tab ${subj.id === appState.subjectId ? 'active' : ''}`;
    btn.setAttribute('aria-selected', String(subj.id === appState.subjectId));
    btn.textContent = subj.short || subj.name;
    btn.addEventListener('click', () => selectSubject(subj.id));
    host.append(btn);
  }
}

function renderMasterySummary() {
  const subj = currentSubject();
  if (!subj) return;
  const lessons = subj.units.flatMap((u) => u.lessons);
  const maxStars = lessons.length * 5;
  let earned = 0;
  for (const l of lessons) {
    earned += appState.progress.lessons?.[l.id]?.stars || 0;
  }
  $('#mastery-subject-label').textContent = subj.name;
  $('#mastery-stars-count').textContent = `${earned} / ${maxStars} ★`;
  $('#mastery-bar-fill').style.width = `${maxStars ? Math.round((earned / maxStars) * 100) : 0}%`;
  $('#lesson-count-label').textContent = `${lessons.length} LESSON${lessons.length === 1 ? '' : 'S'}`;
}

function starsMarkup(count) {
  let html = '';
  for (let i = 1; i <= 5; i += 1) {
    html += `<span class="${i <= count ? 'filled' : ''}">★</span>`;
  }
  return html;
}

function renderSidebarLessons() {
  const subj = currentSubject();
  if (!subj) return;
  const nav = $('#lesson-list');
  nav.replaceChildren();

  $('#explore-btn').classList.toggle('active', appState.mode === 'explore');

  for (const unit of subj.units) {
    const group = document.createElement('div');
    const containsActive = unit.lessons.some((l) => l.id === appState.lessonId);
    if (containsActive) appState.openUnits.add(unit.id);
    const isOpen = appState.openUnits.has(unit.id);
    group.className = `unit-group ${isOpen ? 'open' : ''}`;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'unit-toggle';
    toggle.innerHTML = `<span>${unit.title}</span><span class="unit-chevron">›</span>`;
    toggle.addEventListener('click', () => {
      if (appState.openUnits.has(unit.id)) appState.openUnits.delete(unit.id);
      else appState.openUnits.add(unit.id);
      group.classList.toggle('open');
    });

    const list = document.createElement('div');
    list.className = 'unit-lessons';
    for (const les of unit.lessons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = appState.mode === 'guided' && appState.lessonId === les.id;
      btn.className = `lesson-button ${active ? 'active' : ''}`;
      btn.dataset.lesson = les.id;
      btn.setAttribute('aria-pressed', String(active));
      const starCount = appState.progress.lessons?.[les.id]?.stars || 0;
      btn.innerHTML = `
        <span class="lesson-icon">${les.icon}</span>
        <span class="lesson-meta">
          <span class="lesson-name">${les.title}</span>
          <span class="lesson-stars" aria-label="${starCount} of 5 stars">${starsMarkup(starCount)}</span>
        </span>
      `;
      btn.addEventListener('click', () => loadLesson(les.id, nextSuggestedLevel(les.id)));
      list.append(btn);
    }

    group.append(toggle, list);
    nav.append(group);
  }
  renderMasterySummary();
}

function nextSuggestedLevel(lessonId) {
  const levels = appState.progress.lessons?.[lessonId]?.levels || [];
  for (let l = 1; l <= 5; l += 1) {
    if (!levels.includes(l)) return l;
  }
  return 5;
}

// ── Level Bar (5 Mastery Stars per Lesson) ───────────────────────────────

function renderLevelBar() {
  const bar = $('#level-bar');
  bar.replaceChildren();
  const mastered = new Set(appState.progress.lessons?.[appState.lessonId]?.levels || []);
  for (const meta of appState.levelsMeta) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isMastered = mastered.has(meta.level);
    btn.className = `level-pill ${appState.level === meta.level ? 'active' : ''} ${isMastered ? 'mastered' : ''} ${meta.solo ? 'solo-pill' : ''}`;
    btn.title = `${meta.name}: ${meta.desc}`;
    btn.innerHTML = `<span class="lvl-star">${isMastered ? '★' : '☆'}</span><span>${meta.solo ? '5 Solo' : meta.level}</span>`;
    btn.addEventListener('click', () => loadLesson(appState.lessonId, meta.level));
    bar.append(btn);
  }
}

// ── Loading Guided Lessons vs Open Canvas ("Just Talk") ──────────────────

function stopDemoPlayback() {
  for (const t of appState.demoTimers) clearTimeout(t);
  appState.demoTimers = [];
}

async function selectSubject(subjectId) {
  stopDemoPlayback();
  appState.subjectId = subjectId;
  const subj = currentSubject();
  renderSubjects();
  if (appState.mode === 'explore') {
    enterExploreMode();
    return;
  }
  const firstLesson = subj?.units?.[0]?.lessons?.[0];
  if (firstLesson) {
    appState.openUnits.add(subj.units[0].id);
    await loadLesson(firstLesson.id, nextSuggestedLevel(firstLesson.id));
  }
}

async function loadLesson(lessonId, level = 1, { fresh = false } = {}) {
  stopDemoPlayback();
  appState.mode = 'guided';
  appState.lessonId = lessonId;
  appState.level = level;
  appState.hintRung = 0;
  appState.hintsUsed = 0;
  appState.revealedSteps = 0;
  appState.usingAltStage = false;
  appState.lastVerdict = null;

  const data = await apiPost('/api/tutor/problem', { lesson_id: lessonId, level, fresh });
  appState.problem = data.problem;
  appState.subjectId = data.problem.subject_id;
  appState.progress = data.progress;
  appState.currentEquation = data.problem.current_equation || '';

  scheduler.clear({ keepStage: true });
  renderSubjects();
  renderSidebarLessons();
  renderGuidedView();
  syncVoiceSession();
}

function renderGuidedView() {
  const p = appState.problem;
  if (!p) return;
  $('#crumb-subject').textContent = p.subject_name;
  $('#crumb').textContent = p.title;
  $('#board-kicker').textContent = `${p.subject_name.toUpperCase()} · ${p.unit_title.toUpperCase()}`;
  $('#lesson-title').textContent = p.title;
  $('#lesson-subtitle').textContent = p.subtitle;

  $('#level-bar').classList.remove('hidden');
  $('#explore-stage-bar').classList.add('hidden');
  $('#problem-banner').classList.remove('hidden');
  $('#explore-banner').classList.add('hidden');
  $('#fresh-problem-btn').classList.remove('hidden');
  $('#alt-stage-btn').classList.toggle('hidden', !p.alt_stage);

  const badge = $('#level-badge');
  badge.textContent = p.level_badge;
  badge.classList.toggle('is-solo', Boolean(p.solo));

  $('#problem').innerHTML = renderMathHTML(p.problem);
  $('#question').textContent = p.solo
    ? 'Solo Mastery Check — solve independently with zero hints to earn ★5!'
    : p.question;
  $('#step-input').placeholder = p.placeholder || 'Say or type a step…';

  renderLevelBar();
  updateHintButton();
  $('#hint-banner').classList.add('hidden');

  stage.setStage(appState.usingAltStage && p.alt_stage ? p.alt_stage : p.stage);
}

function enterExploreMode() {
  stopDemoPlayback();
  appState.mode = 'explore';
  appState.problem = null;
  appState.currentEquation = '';
  appState.hintRung = 0;
  appState.hintsUsed = 0;
  appState.lastVerdict = null;

  const subj = currentSubject();
  scheduler.clear({ keepStage: true });
  renderSidebarLessons();

  $('#crumb-subject').textContent = subj?.name || 'Linear Algebra';
  $('#crumb').textContent = 'Just Talk · Open Canvas';
  $('#board-kicker').textContent = `OPEN CANVAS · ${subj?.name?.toUpperCase() || 'LINEAR ALGEBRA'}`;
  $('#lesson-title').textContent = 'Just Talk · Open Canvas';
  $('#lesson-subtitle').textContent = subj?.tagline || 'Ask anything aloud — Pip thinks with you and draws live visuals.';

  $('#level-bar').classList.add('hidden');
  $('#explore-stage-bar').classList.remove('hidden');
  $('#problem-banner').classList.add('hidden');
  $('#explore-banner').classList.remove('hidden');
  $('#fresh-problem-btn').classList.add('hidden');
  $('#alt-stage-btn').classList.add('hidden');
  $('#hint-banner').classList.add('hidden');
  $('#explore-banner-title').textContent = `What’s on your mind in ${subj?.name || 'Math'}?`;
  $('#step-input').placeholder = 'Bring an equation (3x + 5 = 20), a matrix ([[2,1],[0,1]]), or a question…';

  // Render clickable starter sparks
  const sparkHost = $('#spark-chips');
  sparkHost.replaceChildren();
  for (const spark of subj?.sparks || []) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'spark-chip';
    chip.textContent = `✦ ${spark.label}`;
    chip.addEventListener('click', () => triggerExploreSpark(spark));
    sparkHost.append(chip);
  }

  // Default interactive flagship visual for the selected subject!
  if (subj?.id === 'linear_algebra') {
    stage.setStage({
      kind: 'matrix_transform',
      title: '2D Linear Transformation Sandbox',
      subtitle: 'Drag î and ĵ to warp space live — or talk to Pip about any Linear Algebra idea!',
      matrix: [[2, 1], [0, 1.5]],
      det: 3,
      trace: 3.5,
      showEigen: false,
      vectors: [],
      t: 1,
    });
  } else if (subj?.id === 'calculus') {
    void runQuickStage('curve', 'x^2', 'y = x² and Tangent Line');
  } else {
    void runQuickStage('lines', '3x + 5 = 20', 'Crossing Lines · 3x + 5 = 20');
  }

  updateHintButton();
  syncVoiceSession();
}

async function triggerExploreSpark(spark) {
  addTranscript({ role: 'user', text: spark.prompt, partial: false, itemId: `spark_${Date.now()}` });
  if (spark.problem) {
    await submitLearnerStep(`Help me solve ${spark.problem}`, { source: 'spark' });
    return;
  }
  if (spark.visual) {
    const res = await apiPost('/api/tutor/tool', {
      name: 'board_visual',
      arguments: spark.visual,
      context: { mode: 'explore' },
    });
    scheduler.scheduleSequence(res.board_commands || [], { leadMs: 0, stepMs: 120 });
    showStageToast(`Surfaced: ${spark.visual.title}`);
    if (client) {
      client.sendBoardEvent(`[board] Learner clicked explore prompt: "${spark.prompt}". The visual "${spark.visual.title}" is now on the stage. Explain it warmly in 1-2 sentences and invite them to interact with it!`);
    } else {
      setCaption('ready', `Loaded "${spark.visual.title}" — drag handles on the stage or click Start talking!`);
    }
  }
}

async function runQuickStage(kind, spec = '', title = '') {
  const res = await apiPost('/api/tutor/tool', {
    name: 'board_visual',
    arguments: { kind, spec, title },
    context: { mode: appState.mode },
  });
  scheduler.scheduleSequence(res.board_commands || [], { leadMs: 0 });
}

// ── Learner Step Submission (Voice Transcript OR Typed Input OR Inline Edit) ─

async function submitLearnerStep(rawText, { source = 'typed', alreadyInVoice = false } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return;

  const res = await apiPost('/api/tutor/interpret-step', {
    utterance: text,
    mode: appState.mode,
    subject_id: appState.subjectId,
    lesson_id: appState.mode === 'guided' ? appState.lessonId : 'explore',
    level: appState.level,
    current_equation: appState.currentEquation,
    problem: appState.problem || {},
    hints_used: appState.hintsUsed,
  });

  if (res.progress) {
    appState.progress = res.progress;
    renderSidebarLessons();
    if (appState.mode === 'guided') renderLevelBar();
  }

  // Handle still-thinking fragments quietly
  if (res.kind === 'thinking') {
    setCaption('listening', 'Take your time…');
    return;
  }

  // Handle hint requests via voice
  if (res.kind === 'hint_request') {
    if (!appState.problem?.solo) void requestNextHint();
    return;
  }

  // Update active equation if SymPy advanced it or created a new problem!
  if (res.current_equation) {
    appState.currentEquation = res.current_equation;
    if (res.kind === 'new_problem') {
      $('#problem-banner').classList.remove('hidden');
      $('#problem').innerHTML = renderMathHTML(res.problem_text || res.current_equation);
      $('#question').textContent = 'What would you do first to get x alone?';
    }
  }

  // Apply board commands IMMEDIATELY so learner's step lands in pencilled teal ink!
  const cmds = res.board_commands || [];
  if (cmds.length) {
    appState.lastVerdict = res;
    for (const cmd of cmds) {
      scheduler.applyImmediate(cmd);
    }

    // If voice is NOT currently active (keyboard/edit mode), settle the pencilled line
    // crisply after a short beat so the user sees the full pencil → settled ink + rough circle lifecycle!
    if (!client) {
      setTimeout(() => {
        scheduler.settlePendingLearnerLines();
        if (res.message) {
          setCaption(res.solved ? 'speaking' : 'ready', res.message);
          addTranscript({ role: 'assistant', text: res.message, partial: false, responseId: `local_${Date.now()}` });
        }
        if (res.solved) celebrateMastery();
      }, 460);
    } else {
      // Voice is live! Sync the authoritative SymPy verdict into session instructions
      syncVoiceSession();
      if (!alreadyInVoice) {
        // Typed or edited on the board -> send tagged [board] event so Pip reacts aloud!
        const verdictNote = res.message ? ` (SymPy verdict: ${res.verdict}. ${res.message})` : '';
        client.sendBoardEvent(`[board] Learner ${source === 'edit' ? 'corrected their step to' : 'wrote on the board'}: "${text}"${verdictNote}`);
      }
      if (res.solved) celebrateMastery();
    }

    // Reset hint rung on progress
    if (res.verdict === 'progress' || res.verdict === 'solved') {
      appState.hintRung = 0;
      updateHintButton();
      $('#hint-banner').classList.add('hidden');
    }
  } else if (source === 'typed' && client) {
    // Free-form typed question in Open Canvas / Guided mode -> send straight to Pip!
    addTranscript({ role: 'user', text, partial: false, itemId: `typed_${Date.now()}` });
    client.sendBoardEvent(text);
  } else if (source === 'typed' && !client) {
    addTranscript({ role: 'user', text, partial: false, itemId: `typed_${Date.now()}` });
    setCaption('ready', 'Start talking with Pip to discuss open questions, or type a math step / equation!');
  }
}

function celebrateMastery() {
  // Reveal full resultant on interactive stage if it was hidden during practice!
  const st = stage.getStage();
  if (st && st.hideResult) {
    st.hideResult = false;
    stage.render();
  }
  const scene = $('#pip-scene');
  scene.classList.add('celebrating');
  setTimeout(() => scene.classList.remove('celebrating'), 1400);
  if (appState.mode === 'guided') {
    showStageToast(`★ Level ${appState.level} mastered! Saved locally.`);
  }
}

// ── 4-Rung Socratic Hint Ladder ──────────────────────────────────────────

function updateHintButton() {
  const btn = $('#hint-btn');
  const lbl = $('#hint-btn-label');
  if (appState.mode === 'explore') {
    btn.disabled = true;
    lbl.textContent = 'Ask Pip anything';
    return;
  }
  if (appState.problem?.solo) {
    btn.disabled = true;
    lbl.textContent = '★5 Solo · No hints';
    return;
  }
  btn.disabled = false;
  const names = ['Notice', 'Point', 'Name', 'Show 1 step'];
  const next = Math.min(4, appState.hintRung + 1);
  lbl.textContent = `Hint · ${names[next - 1]} (${next}/4)`;
}

async function requestNextHint() {
  if (appState.problem?.solo || appState.mode === 'explore') return;
  appState.hintRung = Math.min(4, appState.hintRung + 1);
  appState.hintsUsed += 1;

  const res = await apiPost('/api/tutor/hint', {
    rung: appState.hintRung,
    current_equation: appState.currentEquation,
    problem: appState.problem || {},
    revealed_steps: appState.revealedSteps,
  });

  if (typeof res.revealed_step_index === 'number') {
    appState.revealedSteps = Math.max(appState.revealedSteps, res.revealed_step_index + 1);
  }
  if (res.current_equation) {
    appState.currentEquation = res.current_equation;
  }

  $('#hint-rung-pill').textContent = `${res.name} (${res.rung}/4)`;
  $('#hint-banner-text').textContent = res.text;
  $('#hint-banner').classList.remove('hidden');

  if (res.board_commands?.length) {
    scheduler.scheduleSequence(res.board_commands, { leadMs: 0, stepMs: 220 });
  }
  if (res.rung === 4) {
    appState.hintRung = 0; // Next step starts fresh at Notice
  }
  updateHintButton();

  if (client) {
    client.sendBoardEvent(`[board] Learner asked for hint rung ${res.rung} (${res.name}). Guidance shown: ${res.text}`, { triggerResponse: true });
  }
}

// ── Stage Direct-Manipulation Handler (Drag Lines / Vectors / î & ĵ) ─────

function handleStageInteraction(detail) {
  if (!detail) return;
  showStageToast(client ? `${detail.summary} · Pip notified` : detail.summary);
  addTranscript({ role: 'board', text: detail.summary, partial: false, itemId: `drag_${Date.now()}` });
  if (client && detail.boardText) {
    client.sendBoardEvent(detail.boardText, { triggerResponse: true });
  }
}

// ── Built-in 90-Second Demo Replay ───────────────────────────────────────

function runDemoReplay() {
  stopDemoPlayback();
  appState.mode = 'guided';
  appState.subjectId = 'algebra';
  appState.lessonId = 'alg_two_step';
  appState.level = 1;
  appState.currentEquation = '3x + 5 = 20';
  appState.problem = {
    subject_id: 'algebra',
    subject_name: 'Algebra Foundations',
    unit_title: 'Live Demo',
    lesson_id: 'alg_two_step',
    title: 'Two-Step Equations · Live Demo',
    subtitle: 'Watch learner ink, amber diagnosis, mid-word barge-in, and draggable crossing lines.',
    level: 1,
    level_badge: '▶ 90s Demo',
    solo: false,
    problem: '3x + 5 = 20',
    current_equation: '3x + 5 = 20',
    question: 'Watch how your steps appear in teal, wrong turns show gently in amber, and the graph stays live.',
    answer_type: 'equation',
    answer: 5,
    placeholder: 'Try typing or dragging the line!',
    stage: DEMO_REPLAY_BEATS[0].stage,
  };

  scheduler.clear({ keepStage: true });
  renderSubjects();
  renderSidebarLessons();
  renderGuidedView();

  for (const beat of DEMO_REPLAY_BEATS) {
    const timer = setTimeout(() => {
      setCaption(beat.cmd?.cmd === 'settle' ? 'speaking' : 'listening', beat.caption);
      if (beat.cmd) scheduler.applyImmediate(beat.cmd);
      if (beat.stage) stage.setStage(beat.stage);
    }, beat.delay);
    appState.demoTimers.push(timer);
  }
}

// ── Realtime Voice Connection (Parakeet + Qwen3.5-4B + Kokoro) ───────────

function syncVoiceSession() {
  if (!client) return;
  const instructions = buildTutorInstructions({
    subject: currentSubject(),
    mode: appState.mode,
    problem: appState.problem,
    currentEquation: appState.currentEquation,
    boardSummary: scheduler.summarizeForPrompt(),
    lastVerdict: appState.lastVerdict,
  });
  client.updateSession({ instructions });
}

function addTranscript(detail) {
  if (!detail?.text) return;
  const key = `${detail.role}:${detail.itemId || detail.responseId || Date.now()}`;
  let node = transcriptNodes.get(key);
  if (!node) {
    $('.empty-chat')?.remove();
    node = document.createElement('div');
    node.className = `message ${detail.role}`;
    const who = document.createElement('strong');
    who.textContent = detail.role === 'user' ? 'You' : detail.role === 'board' ? 'Board' : 'Pip';
    const body = document.createElement('span');
    node.append(who, body);
    transcriptNodes.set(key, node);
    $('#transcript').append(node);
  }
  node.lastChild.textContent = detail.text;
  node.classList.toggle('partial', Boolean(detail.partial));
  $('#transcript').scrollTop = $('#transcript').scrollHeight;
}

function setVoiceUiState(state) {
  $('#voice-status').textContent = VOICE_STATES[state] || 'Ready when you are';
  $('#status-dot').classList.toggle('live', ['connected', 'user-speaking', 'ai-speaking', 'processing'].includes(state));
  $('#pip-scene').classList.toggle('speaking', state === 'ai-speaking');
  $('#pip-scene').classList.toggle('listening', state === 'user-speaking' || state === 'connected');

  if (state === 'user-speaking') {
    clearTimeout(silenceNudgeTimer);
    setCaption('listening', 'Listening to you…');
  } else if (state === 'processing') {
    lastSpeechEndTs = performance.now();
    setCaption('thinking', 'Thinking…');
  } else if (state === 'ai-speaking') {
    clearTimeout(silenceNudgeTimer);
    // Settle any pencilled learner line the moment Pip starts speaking!
    scheduler.settlePendingLearnerLines();
    if (lastSpeechEndTs) {
      const ms = Math.round(performance.now() - lastSpeechEndTs);
      lastSpeechEndTs = 0;
      const lat = $('#latency-pill');
      lat.textContent = `${(ms / 1000).toFixed(2)}s first audio`;
      lat.classList.remove('hidden');
    }
    setCaption('speaking');
  } else if (state === 'connected') {
    setCaption('listening', pushToTalk ? 'Hold Space to talk' : 'Listening…');
  } else if (state === 'closed') {
    clearTimeout(silenceNudgeTimer);
    setCaption('ready', 'Voice paused — click Start talking or type a step below.');
  }
}

function scheduleSilenceNudge() {
  clearTimeout(silenceNudgeTimer);
  if (!client || appState.mode === 'explore' || appState.problem?.solo) return;
  silenceNudgeTimer = setTimeout(() => {
    if (client && client.status === 'connected') {
      client.sendBoardEvent('[board] 12 seconds of quiet thinking passed. Gently say: "Take your time — want a hint?" in one brief sentence.');
    }
  }, 12_000);
}

async function executeQwenTool({ name, arguments: rawArgs }) {
  const res = await apiPost('/api/tutor/tool', {
    name,
    arguments: rawArgs,
    context: {
      mode: appState.mode,
      subject_id: appState.subjectId,
      current_equation: appState.currentEquation,
    },
  });
  if (res.updated_context?.current_equation) {
    appState.currentEquation = res.updated_context.current_equation;
  }
  if (res.board_commands?.length) {
    // Schedule tutor board strokes pinned to Pip's speaking pace — dropped cleanly on barge-in!
    scheduler.scheduleSequence(res.board_commands, { leadMs: 80, stepMs: 420 });
  }
  return { output: res.output };
}

async function stopVoice() {
  clearTimeout(silenceNudgeTimer);
  const current = client;
  client = null;
  try {
    await current?.close();
  } finally {
    micStream?.getTracks().forEach((t) => t.stop());
    micStream = null;
    muted = false;
    $('#mute').disabled = true;
    $('#mute').textContent = '🎙';
    $('#voice-label').textContent = 'Start talking';
    $('#voice-icon').textContent = '◉';
    $('#voice-tip').textContent = 'Cut in anytime — Pip stops mid-word and listens.';
    setVoiceUiState('closed');
  }
}

async function startVoice() {
  if (connecting) return;
  connecting = true;
  $('#voice-toggle').disabled = true;
  setVoiceUiState('connecting');

  let audioContext;
  try {
    audioContext = new AudioContext({ latencyHint: 'interactive' });
    await audioContext.resume();
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });

    const initialInstructions = buildTutorInstructions({
      subject: currentSubject(),
      mode: appState.mode,
      problem: appState.problem,
      currentEquation: appState.currentEquation,
      boardSummary: scheduler.summarizeForPrompt(),
      lastVerdict: appState.lastVerdict,
    });

    const c = new S2sRealtimeClient({
      transport: 'websocket',
      directUrl: 'ws://localhost:8765/v1/realtime',
      voice: 'bm_fable',
      language: 'en',
      instructions: initialInstructions,
      micStream,
      audioContext,
      tools: TUTOR_TOOLS,
      localVad: true,
      executeTool: executeQwenTool,
    });
    client = c;

    c.addEventListener('status', (e) => setVoiceUiState(e.detail.status));
    c.addEventListener('audio-interrupted', () => {
      // Clean barge-in! Drop all queued unstarted tutor strokes immediately.
      scheduler.cancelPending();
      setCaption('listening', 'Interrupted cleanly — listening to you…');
    });
    c.addEventListener('user-turn-started', () => {
      scheduler.cancelPending();
      clearTimeout(silenceNudgeTimer);
    });
    c.addEventListener('transcript', (e) => {
      const detail = e.detail;
      addTranscript(detail);
      if (detail.role === 'user') {
        setCaption(detail.partial ? 'listening' : 'thinking', `You: "${detail.text}"`);
        // POINT 1 MAGIC: The moment user finishes speaking, immediately interpret & pencil
        // their step on the board in their own colour BEFORE Pip even starts talking!
        if (!detail.partial && detail.text?.trim()) {
          void submitLearnerStep(detail.text, { source: 'voice', alreadyInVoice: true });
        }
      } else if (detail.role === 'assistant') {
        setCaption('speaking', detail.text);
      }
    });
    c.addEventListener('response-finished', (e) => {
      if (e.detail?.latency?.e2eMs) {
        const lat = $('#latency-pill');
        lat.textContent = `${(e.detail.latency.e2eMs / 1000).toFixed(2)}s e2e`;
        lat.classList.remove('hidden');
      }
      scheduleSilenceNudge();
    });
    c.addEventListener('error', (e) => {
      console.error(e.detail.error);
      void stopVoice().then(() => {
        $('#voice-tip').textContent = 'Local voice server not running on :8765. You can still type steps & drag visuals!';
        setVoiceUiState('error');
      });
    });

    await c.connect();
    if (pushToTalk) c.setMuted(true);

    $('#voice-label').textContent = 'End conversation';
    $('#voice-icon').textContent = '■';
    $('#mute').disabled = false;
    $('#voice-tip').textContent = pushToTalk
      ? 'Hold Space bar whenever you want to speak.'
      : 'Connected locally. Interrupt Pip anytime — she stops mid-word.';
  } catch (err) {
    console.error(err);
    await stopVoice();
    if (audioContext && audioContext.state !== 'closed') await audioContext.close().catch(() => {});
    setVoiceUiState('error');
    $('#voice-tip').textContent =
      err?.name === 'NotAllowedError'
        ? 'Allow microphone access in your browser, then try again.'
        : 'Could not reach local voice server (:8765). Start it with bash scripts/local-voice-browser.sh — typing & visuals work offline right now!';
  } finally {
    connecting = false;
    $('#voice-toggle').disabled = false;
  }
}

// ── Session Recap Modal ──────────────────────────────────────────────────

async function openRecapModal() {
  const data = await apiGet('/api/tutor/recap');
  const body = $('#recap-body');
  const recentList = (data.recent_lessons || []).length
    ? data.recent_lessons.map((id) => id.replace(/^(la|alg|calc)_/, '').replace(/_/g, ' ')).join(', ')
    : 'Start any lesson or Open Canvas session to build your recap.';
  body.innerHTML = `
    <div class="recap-stats">
      <div class="recap-stat"><strong>${data.total_stars} ★</strong><span>Mastery Stars</span></div>
      <div class="recap-stat"><strong>${data.solo_count}</strong><span>Solved Solo</span></div>
      <div class="recap-stat"><strong>${data.solved_count}</strong><span>Total Solved</span></div>
    </div>
    <div class="recap-block">
      <h3>What You Practised</h3>
      <p>${recentList}</p>
    </div>
    <div class="recap-block">
      <h3>Most Frequent Slip</h3>
      <p>${data.top_slip || 'No recurring slips recorded yet — clean work!'}</p>
    </div>
    <div class="recap-block">
      <h3>What To Try Next</h3>
      <p>${data.next_suggestion}</p>
    </div>
  `;
  $('#recap-modal').classList.remove('hidden');
}

// ── Wire UI Controls & Keyboard Shortcuts ────────────────────────────────

const stepInput = $('#step-input');
const livePreview = $('#live-preview');
const livePreviewMath = $('#live-preview-math');

stepInput.addEventListener('input', () => {
  const val = stepInput.value.trim();
  if (!val) {
    livePreview.classList.add('hidden');
    return;
  }
  livePreviewMath.innerHTML = formatLivePreview(val);
  livePreview.classList.remove('hidden');
});

function handleSubmitStep() {
  const val = stepInput.value.trim();
  if (!val) return;
  stepInput.value = '';
  livePreview.classList.add('hidden');
  void submitLearnerStep(val, { source: 'typed' });
}

$('#submit-step-btn').addEventListener('click', handleSubmitStep);
stepInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleSubmitStep();
});

$('#hint-btn').addEventListener('click', () => void requestNextHint());
$('#explore-btn').addEventListener('click', () => enterExploreMode());
$('#fresh-problem-btn').addEventListener('click', () => void loadLesson(appState.lessonId, appState.level, { fresh: true }));
$('#clear-board-btn').addEventListener('click', () => scheduler.clear({ keepStage: true }));
$('#undo-line-btn').addEventListener('click', () => scheduler.applyImmediate({ cmd: 'undo_learner_line' }));
$('#demo-btn').addEventListener('click', () => runDemoReplay());
$('#recap-btn').addEventListener('click', () => void openRecapModal());
$('#recap-close').addEventListener('click', () => $('#recap-modal').classList.add('hidden'));
$('#recap-modal').addEventListener('click', (e) => {
  if (e.target === $('#recap-modal')) $('#recap-modal').classList.add('hidden');
});

$('#alt-stage-btn').addEventListener('click', () => {
  if (!appState.problem?.alt_stage) return;
  appState.usingAltStage = !appState.usingAltStage;
  stage.setStage(appState.usingAltStage ? appState.problem.alt_stage : appState.problem.stage);
});

document.querySelectorAll('[data-quick-stage]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const k = btn.dataset.quickStage;
    const defaults = {
      vectors: ['(3, 2), (1, 2) addition', 'Interactive Vectors'],
      matrix_transform: ['[[2, 1], [0, 1.5]]', '2D Linear Transformation'],
      lines: ['3x + 5 = 20', 'Crossing Lines · 3x + 5 = 20'],
      curve: ['x^2 - 2', 'Curve Explorer · f(x) = x² − 2'],
    };
    const [spec, title] = defaults[k] || ['', ''];
    void runQuickStage(k, spec, title);
  });
});

$('#voice-toggle').addEventListener('click', () => (client ? void stopVoice() : void startVoice()));
$('#mute').addEventListener('click', () => {
  if (!client) return;
  muted = !muted;
  client.setMuted(muted);
  $('#mute').textContent = muted ? '◌' : '🎙';
  $('#mute').setAttribute('aria-label', muted ? 'Unmute microphone' : 'Mute microphone');
  $('#voice-tip').textContent = muted ? 'Microphone muted.' : 'Cut in anytime — Pip stops mid-word and listens.';
});

// Hold-to-Talk (Space bar) for noisy rooms
$('#ptt-checkbox').addEventListener('change', (e) => {
  pushToTalk = Boolean(e.target.checked);
  $('#ptt-state').textContent = pushToTalk ? 'Hold Space' : 'Hands-free';
  if (client) client.setMuted(pushToTalk ? !spaceHeld : muted);
});

window.addEventListener('keydown', (e) => {
  if (!pushToTalk || !client || e.code !== 'Space') return;
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || '')) return;
  e.preventDefault();
  if (!spaceHeld) {
    spaceHeld = true;
    client.setMuted(false);
    $('#ptt-state').textContent = '● Talking…';
  }
});

window.addEventListener('keyup', (e) => {
  if (!pushToTalk || !client || e.code !== 'Space') return;
  if (spaceHeld) {
    spaceHeld = false;
    client.setMuted(true);
    $('#ptt-state').textContent = 'Hold Space';
  }
});

window.addEventListener('pagehide', () => {
  micStream?.getTracks().forEach((t) => t.stop());
  void client?.close();
});

// ── Bootstrap App ────────────────────────────────────────────────────────

async function init() {
  try {
    const data = await apiGet('/api/tutor/curriculum');
    appState.subjects = data.subjects || [];
    appState.levelsMeta = data.levels || [];
    appState.progress = data.progress || appState.progress;
    renderSubjects();
    await loadLesson('la_vector_addition', nextSuggestedLevel('la_vector_addition'));
  } catch (err) {
    console.error('Failed to bootstrap tutor curriculum:', err);
    setCaption('ready', 'Could not load tutor backend. Refresh after starting demo/server.py.');
  }
}

void init();
