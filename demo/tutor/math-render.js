/**
 * Offline mathematical typesetter + animated hand-drawn rough-notation SVG marks.
 * Zero external CDN dependencies — works 100% offline with Wi-Fi switched off.
 */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

function formatScalarAtom(raw) {
  let s = escapeHtml(raw);
  // Pretty symbols
  s = s
    .replace(/lambda/gi, 'λ')
    .replace(/->/g, '→')
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/!=/g, '≠')
    .replace(/sqrt\(([^)]+)\)/g, '<span class="m-sqrt">√<span class="m-rad">$1</span></span>');
  // Subscripts & superscripts: x^2, D^3, A^-1, v_1, x_0
  s = s.replace(/([A-Za-zλσx y\)\]])\^(\-?\d+|[A-Za-z]+)/g, '$1<sup>$2</sup>');
  s = s.replace(/([A-Za-z∫proj]+)_([A-Za-z0-9]+)/g, '$1<sub>$2</sub>');
  // Italicize single math variables cleanly (avoid inside tags)
  s = s.replace(/(?<![A-Za-z&;=/<>])([xyzabcvuw])(?![A-Za-z;>])/g, '<var>$1</var>');
  return s;
}

function renderMatrixHtml(matrixLiteral) {
  const rowMatches = [...matrixLiteral.matchAll(/\[([^\[\]]+)\]/g)];
  if (!rowMatches.length) return escapeHtml(matrixLiteral);
  const rows = rowMatches.map((m) =>
    m[1]
      .split(',')
      .map((c) => c.trim())
      .filter((c) => c.length > 0),
  );
  const cols = Math.max(...rows.map((r) => r.length), 1);
  const cellsHtml = rows
    .map((r) => r.map((c) => `<span class="m-cell">${formatScalarAtom(c)}</span>`).join(''))
    .join('');
  return `<span class="m-matrix" data-term="${escapeHtml(matrixLiteral)}" style="--cols:${cols}"><span class="m-br m-br-l" aria-hidden="true"></span><span class="m-grid">${cellsHtml}</span><span class="m-br m-br-r" aria-hidden="true"></span></span>`;
}

/**
 * Split a math expression into semantic tagged terms so hand-drawn rough-notation
 * circles/underlines can target exact terms like "+ 10", "3x", "− 5", or "25".
 */
function tokenizeInlineSegment(seg) {
  // Split around "=" first so LHS, "=", RHS stay clean
  if (seg.includes('=')) {
    const parts = seg.split('=');
    return parts
      .map((part, idx) => {
        const inner = tokenizeTerms(part.trim());
        return idx < parts.length - 1
          ? `${inner}<span class="math-op math-eq" data-term="=">=</span>`
          : inner;
      })
      .join('');
  }
  return tokenizeTerms(seg);
}

function tokenizeTerms(side) {
  if (!side) return '';
  // Split on binary + or − / - outside parentheses
  const tokens = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < side.length; i += 1) {
    const ch = side[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === '+' || ch === '−' || ch === '-') && buf.trim().length > 0) {
      // Avoid splitting immediately after * / × · or unary prefix
      const prev = buf.trim().slice(-1);
      if (!/[*×·/^=(,]/.test(prev)) {
        tokens.push(buf.trim());
        buf = ch === '-' ? '− ' : `${ch} `;
        continue;
      }
    }
    buf += ch;
  }
  if (buf.trim()) tokens.push(buf.trim());

  return tokens
    .map((tok) => {
      const normalized = tok.replace(/\s+/g, ' ').trim();
      const canonicalTerm = normalized.replace(/-/g, '−');
      // Render simple fractions a/b inside a term when clean (e.g. x/2 or 3/4)
      let rendered;
      const fracMatch = normalized.match(/^([+−-]\s*)?([A-Za-z0-9]+)\s*\/\s*([A-Za-z0-9]+)$/);
      if (fracMatch && !/d\/dx/i.test(normalized)) {
        const sign = fracMatch[1] ? `<span class="m-sign">${escapeHtml(fracMatch[1].trim())}</span> ` : '';
        rendered = `${sign}<span class="m-frac"><span class="m-num">${formatScalarAtom(fracMatch[2])}</span><span class="m-den">${formatScalarAtom(fracMatch[3])}</span></span>`;
      } else {
        rendered = formatScalarAtom(normalized);
      }
      return `<span class="math-term" data-term="${escapeHtml(canonicalTerm)}">${rendered}</span>`;
    })
    .join(' ');
}

/**
 * Render any math string (equations, vectors, matrices, derivatives, integrals)
 * into crisp offline HTML with tagged `.math-term` spans.
 */
export function renderMathHTML(text) {
  const input = String(text ?? '').trim();
  if (!input) return '';

  // Find inline matrices [[...],[...]] and preserve them as rich matrix blocks
  const matrixRe = /\[\s*\[[^\]]+\](?:\s*,\s*\[[^\]]+\])*\s*\]/g;
  let out = '';
  let last = 0;
  for (const m of input.matchAll(matrixRe)) {
    const before = input.slice(last, m.index);
    if (before.trim()) out += tokenizeInlineSegment(before);
    out += renderMatrixHtml(m[0]);
    last = (m.index ?? 0) + m[0].length;
  }
  const tail = input.slice(last);
  if (tail.trim()) out += tokenizeInlineSegment(tail);
  return `<span class="math-expr">${out}</span>`;
}

/**
 * Live preview helper for the bottom "Type a step or equation" input bar.
 */
export function formatLivePreview(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  // Friendly normalization for live preview
  const pretty = s
    .replace(/\bminus\b/gi, '−')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bequals\b/gi, '=')
    .replace(/\btimes\b/gi, '·')
    .replace(/\bsubtract\s+(\S+)/i, '− $1 on both sides')
    .replace(/\badd\s+(\S+)/i, '+ $1 on both sides')
    .replace(/\bdivide\s+(?:both\s+sides\s+)?by\s+(\S+)/i, '÷ $1 on both sides')
    .replace(/\bmultiply\s+(?:both\s+sides\s+)?by\s+(\S+)/i, '× $1 on both sides');
  return renderMathHTML(pretty);
}

function normalizeTermForMatch(t) {
  return String(t ?? '')
    .replace(/[-−–]/g, '-')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * Find the best matching `.math-term` inside `container` and draw an animated
 * hand-drawn rough-notation SVG stroke ('circle' | 'underline' | 'highlight' | 'strike').
 */
export function annotateTerm(container, termText, style = 'circle', color = '#d48216') {
  if (!container || !termText) return false;
  const targetNorm = normalizeTermForMatch(termText);
  const candidates = [...container.querySelectorAll('.math-term, .m-matrix')];
  let match =
    candidates.find((el) => normalizeTermForMatch(el.dataset.term || el.textContent) === targetNorm) ||
    candidates.find((el) => normalizeTermForMatch(el.dataset.term || el.textContent).includes(targetNorm)) ||
    candidates.find((el) => targetNorm.includes(normalizeTermForMatch(el.dataset.term || el.textContent)));

  if (!match) match = candidates[candidates.length - 1] || container;

  // Clear previous mark on this element
  match.querySelectorAll('.rough-mark-svg').forEach((n) => n.remove());
  match.classList.add('has-rough-mark');

  const padX = style === 'circle' ? 9 : 4;
  const padY = style === 'circle' ? 6 : 3;
  const w = Math.max(24, match.offsetWidth || 44) + padX * 2;
  const h = Math.max(20, match.offsetHeight || 26) + padY * 2;

  let pathD = '';
  let fill = 'none';
  let strokeWidth = 2.4;
  if (style === 'circle') {
    // Organic hand-drawn loop slightly overshooting the start (classic teacher chalk/pen circle!)
    const rx = w / 2 - 2;
    const ry = h / 2 - 2;
    const cx = w / 2;
    const cy = h / 2;
    pathD = `M ${cx - rx * 0.72} ${cy - ry * 0.85} C ${cx + rx * 0.45} ${cy - ry * 1.15}, ${cx + rx * 1.12} ${cy - ry * 0.35}, ${cx + rx * 0.96} ${cy + ry * 0.28} C ${cx + rx * 0.82} ${cy + ry * 1.08}, ${cx - rx * 0.55} ${cy + ry * 1.06}, ${cx - rx * 0.96} ${cy + ry * 0.32} C ${cx - rx * 1.14} ${cy - ry * 0.36}, ${cx - rx * 0.55} ${cy - ry * 0.98}, ${cx - rx * 0.25} ${cy - ry * 0.92}`;
  } else if (style === 'underline') {
    const y = h - 3;
    pathD = `M 3 ${y} Q ${w * 0.35} ${y - 2.5}, ${w * 0.65} ${y + 1} T ${w - 3} ${y - 1}`;
    strokeWidth = 2.6;
  } else if (style === 'strike') {
    pathD = `M 4 ${h * 0.65} Q ${w * 0.5} ${h * 0.45}, ${w - 4} ${h * 0.32}`;
    strokeWidth = 2.5;
  } else {
    // highlight
    pathD = `M 2 ${h * 0.55} L ${w - 2} ${h * 0.52}`;
    strokeWidth = h * 0.75;
  }

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', `rough-mark-svg rough-${style}`);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.style.width = `${w}px`;
  svg.style.height = `${h}px`;
  svg.style.left = `${-padX}px`;
  svg.style.top = `${-padY}px`;
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathD);
  path.setAttribute('fill', fill);
  path.setAttribute('stroke', color);
  path.setAttribute('stroke-width', String(strokeWidth));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  if (style === 'highlight') path.setAttribute('stroke-opacity', '0.24');

  svg.appendChild(path);
  match.appendChild(svg);

  // Trigger pen write-on animation
  try {
    const len = typeof path.getTotalLength === 'function' ? path.getTotalLength() : 220;
    path.style.strokeDasharray = `${len}`;
    path.style.strokeDashoffset = `${len}`;
    path.getBoundingClientRect();
    path.style.transition = 'stroke-dashoffset 480ms cubic-bezier(.22,1,.36,1)';
    path.style.strokeDashoffset = '0';
  } catch {
    // Headless/JSDOM fallback
  }
  return true;
}
