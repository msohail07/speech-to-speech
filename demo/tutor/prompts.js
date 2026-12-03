/**
 * Subject-aware LLM prompt harness & crisp 5-tool schema for Qwen3.5-4B.
 *
 * Every tool uses flat string/enum arguments (zero nested JSON) so Qwen3.5-4B
 * invokes them reliably via speech-to-speech's <code>name(arg='val')</code> parser,
 * while SymPy/NumPy owns 100% of the mathematical truth.
 */

export const TUTOR_TOOLS = [
  {
    type: 'function',
    name: 'check_math',
    description:
      'Compute or verify any math expression with SymPy before saying a calculated number. Examples: "solve(3x + 5 = 20)", "det([[2,1],[1,3]])", "eigenvalues([[2,1],[1,2]])", "dot((2,1),(1,2))", "(3,2) + (1,2)", "diff(x^3 - 3x)".',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Math expression or query to verify with SymPy.',
        },
      },
      required: ['expression'],
    },
  },
  {
    type: 'function',
    name: 'board_write',
    description:
      'Write a clean math equation, vector, matrix, or step onto the shared learning board as you explain it. Never put long prose sentences on the board — math only.',
    parameters: {
      type: 'object',
      properties: {
        math: {
          type: 'string',
          description: 'Concise mathematical line to display, e.g. "A v = λ v" or "3x = 15" or "det(A) = 6".',
        },
        label: {
          type: 'string',
          description: 'Short 2-5 word label above the math line, e.g. "Eigenvector rule".',
        },
        operation: {
          type: 'string',
          description: 'Optional operation applied to both sides, e.g. "Subtract 5 from both sides".',
        },
      },
      required: ['math'],
    },
  },
  {
    type: 'function',
    name: 'board_mark',
    description:
      'Draw a hand-drawn circle or underline around one specific term on the latest board line to draw the learner’s eye.',
    parameters: {
      type: 'object',
      properties: {
        term: {
          type: 'string',
          description: 'Exact term to mark, e.g. "+ 10", "3x", "25", "− 3".',
        },
        style: {
          type: 'string',
          enum: ['circle', 'underline', 'highlight'],
          description: 'Hand-drawn mark style.',
        },
      },
      required: ['term'],
    },
  },
  {
    type: 'function',
    name: 'board_visual',
    description:
      'Show an interactive visual on the right-hand stage whenever a picture helps explain the idea (vectors, crossing lines, 2D matrix warp with draggable i-hat/j-hat, matrix grid, balance scale, or curve plot).',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['vectors', 'lines', 'matrix_transform', 'matrix_calc', 'balance', 'curve'],
          description: 'Visual widget type.',
        },
        spec: {
          type: 'string',
          description:
            'Simple math spec: for matrix_transform pass "[[2,1],[0,1.5]]" (add "eigen" for eigenlines); for vectors pass "(3,2), (1,2) addition" or "(2,1), (-1,2) dot"; for lines pass "3x + 5 = 20"; for curve pass "x^2 - 4".',
        },
        title: {
          type: 'string',
          description: 'Short visual title, e.g. "Shear Matrix" or "Crossing Lines".',
        },
      },
      required: ['kind', 'spec'],
    },
  },
  {
    type: 'function',
    name: 'board_problem',
    description:
      'Start a new problem on the board when the learner brings their own problem or asks for a practice problem.',
    parameters: {
      type: 'object',
      properties: {
        problem: {
          type: 'string',
          description: 'The math problem to place at the top of the board, e.g. "3x + 5 = 20".',
        },
        title: {
          type: 'string',
          description: 'Short title for the problem.',
        },
      },
      required: ['problem'],
    },
  },
];

/**
 * Build dynamic session instructions tailored to subject, mode, live board lines,
 * and the SymPy-verified verdict of the learner's latest step.
 */
export function buildTutorInstructions({
  subject,
  mode = 'guided',
  problem = null,
  currentEquation = '',
  boardSummary = 'No steps written yet.',
  lastVerdict = null,
}) {
  const subjectHarness =
    subject?.harness ||
    'You are Pip, a warm, patient local math tutor specializing in Linear Algebra and Algebra.';

  const coreRules = [
    'SPEAKING RULES:',
    '- Keep every turn brief: 1 to 2 short spoken sentences, ending with one gentle question.',
    '- Speak math in plain English words, NEVER raw symbols (say "three x plus five equals twenty", never "3x + 5 = 20"; say "two comma one", never "(2,1)").',
    '- NEVER invent or guess arithmetic: trust the SymPy verdict below or call check_math first.',
    '- NEVER scold on a wrong turn. Praise what was sound, point at the amber/circled spot, and ask the learner to take another look.',
    '- Messages starting with "[board]" describe something the learner just typed, dragged on the graph, or changed on the canvas — react warmly and naturally to what they just did!',
    '- Praise the move (not the person), and do not praise on every single turn.',
    '- Do not mention camera, video, or tool function names.',
  ].join('\n');

  let modeSection = '';
  if (mode === 'explore') {
    modeSection = [
      `ACTIVE MODE: OPEN CANVAS ("Just Talk" Free Explore) · Subject: ${subject?.name || 'Linear Algebra'}.`,
      'The learner wants to talk freely about whatever is on their mind right now.',
      'Listen to their question or curiosity, think of a clear, intuitive mini-plan, and PROACTIVELY call board_visual and board_write so they see the math come alive as you talk!',
      'Encourage them to drag vectors, lines, or i-hat and j-hat on the interactive stage to test their intuition.',
      currentEquation ? `Current equation on board: ${currentEquation}.` : '',
      `Visible board lines: ${boardSummary}`,
    ]
      .filter(Boolean)
      .join('\n');
  } else if (problem?.solo) {
    modeSection = [
      `ACTIVE MODE: ★5 SOLO MASTERY CHECK · Lesson: ${problem.title}.`,
      `Problem on board: ${problem.problem}.`,
      'IMPORTANT: This is an independent exit check! Do NOT give hints or reveal steps unless the learner explicitly exits solo mode. Only confirm warmly once SymPy marks the problem solved.',
      `Visible board lines: ${boardSummary}`,
    ].join('\n');
  } else if (problem) {
    modeSection = [
      `ACTIVE MODE: GUIDED LESSON · Subject: ${subject?.name || 'Linear Algebra'} · Lesson: ${problem.title} (${problem.level_badge || 'Level 1'}).`,
      `Board problem: ${problem.problem}.`,
      currentEquation && currentEquation !== problem.problem ? `Current simplified equation: ${currentEquation}.` : '',
      `Question for learner: ${problem.question || ''}`,
      'Keep the learner doing the thinking: ask before telling, and never hand over the final answer early.',
      `Visible board lines: ${boardSummary}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  let verdictSection = '';
  if (lastVerdict) {
    verdictSection = [
      'LATEST SYMPY-VERIFIED BOARD UPDATE (AUTHORITATIVE TRUTH — DO NOT CONTRADICT):',
      `- Verdict: ${lastVerdict.verdict || 'info'}`,
      lastVerdict.result ? `- Result on board: ${lastVerdict.result} (say: ${lastVerdict.spoken_result || lastVerdict.result})` : '',
      lastVerdict.diagnosis ? `- Likely slip: ${lastVerdict.diagnosis}` : '',
      lastVerdict.mark_term ? `- Circled term on board: ${lastVerdict.mark_term}` : '',
      lastVerdict.message ? `- Pedagogical cue: ${lastVerdict.message}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [subjectHarness, coreRules, modeSection, verdictSection].filter(Boolean).join('\n\n');
}
