/**
 * Interactive 60fps Offline SVG Visual Stage (Mafs-inspired).
 * Supports 6 interactive visualizers:
 *   1. vectors          – draggable arrows, tip-to-tail addition, scalar slider, dot-product angle/90° glow, span sliders, projection shadow
 *   2. lines            – equation-as-crossing-lines with draggable horizontal/sloped line handle & live moving intersection
 *   3. matrix_transform – live-warping 2D linear transformation grid, shaded det(A) parallelogram, draggable î and ĵ, morph slider & eigenlines
 *   4. matrix_calc      – interactive row/column spotlight matrix calculator
 *   5. balance          – dynamic algebraic balance scale with gentle tilt feedback
 *   6. curve            – SymPy-sampled 1D function plotter with draggable point & live tangent slope f'(x)
 */

import { escapeHtml } from './math-render.js';

const SVG_W = 420;
const SVG_H = 330;
const PAD = 28;

function fmtNum(n) {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

function snap(v, step = 0.5) {
  return Math.round(v / step) * step;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class InteractiveStage {
  /**
   * @param {HTMLElement} host
   * @param {{ onInteraction?: (detail: any) => void }} [callbacks]
   */
  constructor(host, { onInteraction } = {}) {
    this.host = host;
    this.onInteraction = onInteraction || (() => {});
    this.state = null;
    this._animFrame = 0;
    this._drag = null;
  }

  setStage(stageConfig) {
    if (this._animFrame) cancelAnimationFrame(this._animFrame);
    this._animFrame = 0;
    this.state = structuredClone(stageConfig);
    this.render();
  }

  getStage() {
    return this.state;
  }

  render() {
    if (!this.host || !this.state) return;
    const kind = this.state.kind || 'vectors';
    if (kind === 'vectors') this._renderVectors();
    else if (kind === 'lines') this._renderLines();
    else if (kind === 'matrix_transform') this._renderMatrixTransform();
    else if (kind === 'matrix_calc') this._renderMatrixCalc();
    else if (kind === 'balance') this._renderBalance();
    else if (kind === 'curve') this._renderCurve();
    else this._renderVectors();
  }

  // ── Shared coordinate projection helpers ─────────────────────────────────

  _projector(bounds) {
    const { xMin, xMax, yMin, yMax } = bounds;
    const innerW = SVG_W - PAD * 2;
    const innerH = SVG_H - PAD * 2;
    const toPx = (x, y) => [
      PAD + ((x - xMin) / (xMax - xMin)) * innerW,
      SVG_H - PAD - ((y - yMin) / (yMax - yMin)) * innerH,
    ];
    const toMath = (px, py) => [
      xMin + ((px - PAD) / innerW) * (xMax - xMin),
      yMin + ((SVG_H - PAD - py) / innerH) * (yMax - yMin),
    ];
    return { toPx, toMath, bounds };
  }

  _gridSvg({ toPx, bounds }, stepX = 1, stepY = 1) {
    const { xMin, xMax, yMin, yMax } = bounds;
    const lines = [];
    const startX = Math.ceil(xMin / stepX) * stepX;
    for (let x = startX; x <= xMax + 1e-6; x += stepX) {
      const [px] = toPx(x, 0);
      const isAxis = Math.abs(x) < 1e-6;
      lines.push(`<line x1="${px.toFixed(1)}" y1="${PAD}" x2="${px.toFixed(1)}" y2="${SVG_H - PAD}" class="${isAxis ? 'st-axis' : 'st-grid'}"/>`);
      if (!isAxis && Math.abs(x - Math.round(x)) < 1e-6) {
        const [, ay] = toPx(0, clamp(0, yMin, yMax));
        lines.push(`<text x="${px.toFixed(1)}" y="${(ay + 14).toFixed(1)}" text-anchor="middle" class="st-tick">${Math.round(x)}</text>`);
      }
    }
    const startY = Math.ceil(yMin / stepY) * stepY;
    for (let y = startY; y <= yMax + 1e-6; y += stepY) {
      const [, py] = toPx(0, y);
      const isAxis = Math.abs(y) < 1e-6;
      lines.push(`<line x1="${PAD}" y1="${py.toFixed(1)}" x2="${SVG_W - PAD}" y2="${py.toFixed(1)}" class="${isAxis ? 'st-axis' : 'st-grid'}"/>`);
      if (!isAxis && Math.abs(y - Math.round(y)) < 1e-6) {
        const [ax] = toPx(clamp(0, xMin, xMax), 0);
        lines.push(`<text x="${(ax - 8).toFixed(1)}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" class="st-tick">${Math.round(y)}</text>`);
      }
    }
    const [ox, oy] = toPx(clamp(0, xMin, xMax), clamp(0, yMin, yMax));
    lines.push(`<text x="${SVG_W - PAD + 8}" y="${(oy + 4).toFixed(1)}" class="st-axis-lbl">x</text>`);
    lines.push(`<text x="${(ox + 7).toFixed(1)}" y="${PAD - 8}" class="st-axis-lbl">y</text>`);
    return lines.join('');
  }

  _svgCoordsFromPointer(svg, event) {
    const rect = svg.getBoundingClientRect();
    return [
      ((event.clientX - rect.left) / rect.width) * SVG_W,
      ((event.clientY - rect.top) / rect.height) * SVG_H,
    ];
  }

  // ── 1. INTERACTIVE 2D VECTORS ────────────────────────────────────────────

  _renderVectors() {
    const s = this.state;
    const vecs = s.vectors || [];
    const mode = s.mode || 'addition';

    // Compute dynamic comfortable bounds
    let maxCoord = 5;
    for (const v of vecs) maxCoord = Math.max(maxCoord, Math.abs(v.x) + 1.5, Math.abs(v.y) + 1.5);
    if (mode === 'addition' && vecs.length >= 2) {
      maxCoord = Math.max(maxCoord, Math.abs(vecs[0].x + vecs[1].x) + 1.5, Math.abs(vecs[0].y + vecs[1].y) + 1.5);
    } else if (mode === 'scaling' && vecs.length >= 1) {
      const c = Number(s.scalar ?? 2);
      maxCoord = Math.max(maxCoord, Math.abs(vecs[0].x * c) + 1.5, Math.abs(vecs[0].y * c) + 1.5);
    } else if (mode === 'combination' && vecs.length >= 2) {
      const c1 = Number(s.scalars?.c1 ?? 1), c2 = Number(s.scalars?.c2 ?? 1);
      maxCoord = Math.max(maxCoord, Math.abs(c1 * vecs[0].x + c2 * vecs[1].x) + 1.5, Math.abs(c1 * vecs[0].y + c2 * vecs[1].y) + 1.5);
    }
    const span = Math.min(12, Math.ceil(maxCoord));
    const step = span > 7 ? 2 : 1;
    const proj = this._projector({ xMin: -span, xMax: span, yMin: -span, yMax: span });
    const { toPx, toMath } = proj;

    const defs = [
      ['purple', '#6858d6'],
      ['teal', '#0e8a8a'],
      ['amber', '#d97724'],
      ['emerald', '#1f9d68'],
      ['slate', '#8d86a8'],
    ]
      .map(
        ([id, col]) =>
          `<marker id="arr-${id}" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0.5 L8.5 4.5 L0 8.5 Z" fill="${col}"/></marker>`,
      )
      .join('');

    const markerFor = (color) => {
      if (color === '#0e8a8a') return 'url(#arr-teal)';
      if (color === '#d97724') return 'url(#arr-amber)';
      if (color === '#1f9d68') return 'url(#arr-emerald)';
      if (color === '#8d86a8') return 'url(#arr-slate)';
      return 'url(#arr-purple)';
    };

    const arrow = (x1, y1, x2, y2, color, label, opts = {}) => {
      const [sx, sy] = toPx(x1, y1);
      const [ex, ey] = toPx(x2, y2);
      const dx = ex - sx, dy = ey - sy;
      const len = Math.hypot(dx, dy) || 1;
      const lx = ex + (dx / len) * 14;
      const ly = ey + (dy / len) * 14;
      return `
        <line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"
          stroke="${color}" stroke-width="${opts.width || 3.4}" stroke-linecap="round"
          ${opts.dash ? `stroke-dasharray="${opts.dash}"` : ''}
          ${opts.opacity ? `opacity="${opts.opacity}"` : ''}
          marker-end="${markerFor(color)}"/>
        ${label ? `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="st-vec-lbl" fill="${color}" text-anchor="middle">${escapeHtml(label)}</text>` : ''}
      `;
    };

    let overlay = '';
    let readout = '';
    let controlsHtml = '';

    if (mode === 'addition' && vecs.length >= 2) {
      const [a, b] = vecs;
      const rx = a.x + b.x, ry = a.y + b.y;
      if (s.hideResult) {
        readout = `<span>a = (${fmtNum(a.x)}, ${fmtNum(a.y)})</span> · <span>b = (${fmtNum(b.x)}, ${fmtNum(b.y)})</span> · <strong>a + b = (?, ?)</strong>`;
      } else {
        const [p0x, p0y] = toPx(0, 0);
        const [pax, pay] = toPx(a.x, a.y);
        const [pbx, pby] = toPx(b.x, b.y);
        const [prx, pry] = toPx(rx, ry);
        overlay += `<polygon points="${p0x},${p0y} ${pax},${pay} ${prx},${pry} ${pbx},${pby}" fill="#6858d6" fill-opacity="0.08"/>`;
        overlay += arrow(a.x, a.y, rx, ry, '#0e8a8a', '', { dash: '5 4', width: 2.2, opacity: 0.7 });
        overlay += arrow(0, 0, rx, ry, '#d97724', `a+b (${fmtNum(rx)}, ${fmtNum(ry)})`, { width: 3.8 });
        readout = `<span>a = (${fmtNum(a.x)}, ${fmtNum(a.y)})</span> · <span>b = (${fmtNum(b.x)}, ${fmtNum(b.y)})</span> · <strong>a + b = (${fmtNum(rx)}, ${fmtNum(ry)})</strong>`;
      }
    } else if (mode === 'scaling' && vecs.length >= 1) {
      const v = vecs[0];
      const c = Number(s.scalar ?? 2);
      const sx = v.x * c, sy = v.y * c;
      // Faint span line
      const [lx1, ly1] = toPx(-v.x * 10, -v.y * 10);
      const [lx2, ly2] = toPx(v.x * 10, v.y * 10);
      overlay += `<line x1="${lx1}" y1="${ly1}" x2="${lx2}" y2="${ly2}" stroke="#6858d6" stroke-opacity="0.18" stroke-dasharray="4 4" stroke-width="1.5"/>`;
      overlay += arrow(0, 0, sx, sy, '#0e8a8a', `${fmtNum(c)}v`, { width: 4 });
      readout = `<span>v = (${fmtNum(v.x)}, ${fmtNum(v.y)})</span> · <strong>${fmtNum(c)}v = (${fmtNum(sx)}, ${fmtNum(sy)})</strong>`;
      controlsHtml = `
        <div class="st-slider-row">
          <label>Scalar <strong>c = ${fmtNum(c)}</strong></label>
          <input type="range" min="-3" max="3" step="0.5" value="${c}" data-slider="scalar">
        </div>`;
    } else if (mode === 'dot' && vecs.length >= 2) {
      const [a, b] = vecs;
      const dot = a.x * b.x + a.y * b.y;
      const na = Math.hypot(a.x, a.y), nb = Math.hypot(b.x, b.y);
      const cosT = na > 1e-6 && nb > 1e-6 ? clamp(dot / (na * nb), -1, 1) : 0;
      const deg = Math.round((Math.acos(cosT) * 180) / Math.PI);
      const ortho = Math.abs(dot) < 1e-6 && na > 0 && nb > 0;
      // Draw projection shadow of a onto b
      if (nb > 1e-6) {
        const sc = dot / (nb * nb);
        const px = sc * b.x, py = sc * b.y;
        const [axp, ayp] = toPx(a.x, a.y);
        const [pxp, pyp] = toPx(px, py);
        overlay += `<line x1="${axp}" y1="${ayp}" x2="${pxp}" y2="${pyp}" stroke="#8d86a8" stroke-dasharray="4 4" stroke-width="1.8"/>`;
        overlay += arrow(0, 0, px, py, ortho ? '#1f9d68' : '#d97724', '', { width: 4.5, opacity: 0.75 });
      }
      if (ortho) {
        // Right angle square near origin
        const ux = (a.x / na) * 0.55, uy = (a.y / na) * 0.55;
        const vx = (b.x / nb) * 0.55, vy = (b.y / nb) * 0.55;
        const [p1x, p1y] = toPx(ux, uy);
        const [p2x, p2y] = toPx(ux + vx, uy + vy);
        const [p3x, p3y] = toPx(vx, vy);
        overlay += `<polyline points="${p1x},${p1y} ${p2x},${p2y} ${p3x},${p3y}" fill="none" stroke="#1f9d68" stroke-width="2.4"/>`;
      }
      readout = `<span>a·b = <strong class="${ortho ? 'is-emerald' : ''}">${fmtNum(dot)}</strong></span> · <span>θ = ${deg}°</span>${ortho ? ' · <strong class="is-emerald">⊥ Orthogonal!</strong>' : ''}`;
    } else if (mode === 'combination' && vecs.length >= 2) {
      const [v1, v2] = vecs;
      const c1 = Number(s.scalars?.c1 ?? 1), c2 = Number(s.scalars?.c2 ?? 1);
      const rx = c1 * v1.x + c2 * v2.x, ry = c1 * v1.y + c2 * v2.y;
      const det = v1.x * v2.y - v1.y * v2.x;
      const collapsed = Math.abs(det) < 1e-6;
      // Draw faint span lattice
      for (let k = -4; k <= 4; k += 1) {
        const [x1a, y1a] = toPx(k * v1.x - 6 * v2.x, k * v1.y - 6 * v2.y);
        const [x1b, y1b] = toPx(k * v1.x + 6 * v2.x, k * v1.y + 6 * v2.y);
        overlay += `<line x1="${x1a}" y1="${y1a}" x2="${x1b}" y2="${y1b}" stroke="#6858d6" stroke-opacity="0.09" stroke-width="1"/>`;
      }
      overlay += arrow(0, 0, c1 * v1.x, c1 * v1.y, '#6858d6', '', { dash: '4 3', width: 2.2, opacity: 0.7 });
      overlay += arrow(c1 * v1.x, c1 * v1.y, rx, ry, '#0e8a8a', '', { dash: '4 3', width: 2.2, opacity: 0.7 });
      overlay += arrow(0, 0, rx, ry, '#d97724', `(${fmtNum(rx)}, ${fmtNum(ry)})`, { width: 4 });
      readout = `<strong>${fmtNum(c1)}v₁ + ${fmtNum(c2)}v₂ = (${fmtNum(rx)}, ${fmtNum(ry)})</strong> · <span class="${collapsed ? 'is-amber' : 'is-emerald'}">${collapsed ? 'Collapsed to 1D line!' : 'Spans all of ℝ²'}</span>`;
      controlsHtml = `
        <div class="st-slider-grid">
          <div class="st-slider-row"><label>c₁ = <strong>${fmtNum(c1)}</strong></label><input type="range" min="-3" max="3" step="0.5" value="${c1}" data-slider="c1"></div>
          <div class="st-slider-row"><label>c₂ = <strong>${fmtNum(c2)}</strong></label><input type="range" min="-3" max="3" step="0.5" value="${c2}" data-slider="c2"></div>
        </div>`;
    } else if (mode === 'projection' && vecs.length >= 2) {
      const [a, b] = vecs;
      const aa = a.x * a.x + a.y * a.y || 1;
      const c = (a.x * b.x + a.y * b.y) / aa;
      const px = c * a.x, py = c * a.y;
      const [lx1, ly1] = toPx(-a.x * 10, -a.y * 10);
      const [lx2, ly2] = toPx(a.x * 10, a.y * 10);
      const [bxp, byp] = toPx(b.x, b.y);
      const [pxp, pyp] = toPx(px, py);
      overlay += `<line x1="${lx1}" y1="${ly1}" x2="${lx2}" y2="${ly2}" stroke="#6858d6" stroke-opacity="0.18" stroke-dasharray="4 4" stroke-width="1.5"/>`;
      overlay += `<line x1="${bxp}" y1="${byp}" x2="${pxp}" y2="${pyp}" stroke="#d97724" stroke-dasharray="4 4" stroke-width="2"/>`;
      overlay += arrow(0, 0, px, py, '#1f9d68', 'proj', { width: 4.2 });
      readout = `<strong>proj_a(b) = (${fmtNum(px)}, ${fmtNum(py)})</strong> · <span>scalar c = ${fmtNum(c)}</span>`;
    } else if (vecs.length >= 1) {
      const v = vecs[0];
      const [ox, oy] = toPx(0, 0);
      const [vx, vy] = toPx(v.x, v.y);
      const [rx] = toPx(v.x, 0);
      overlay += `<polyline points="${ox},${oy} ${rx},${oy} ${vx},${vy}" fill="none" stroke="#6858d6" stroke-dasharray="4 4" stroke-opacity="0.45" stroke-width="1.6"/>`;
      readout = `<strong>v = (${fmtNum(v.x)}, ${fmtNum(v.y)})</strong> · <span>‖v‖ = ${fmtNum(Math.hypot(v.x, v.y))}</span>`;
    }

    const baseArrows = vecs.map((v) => arrow(0, 0, v.x, v.y, v.color || '#6858d6', v.label)).join('');
    const handles = vecs
      .filter((v) => v.draggable !== false)
      .map((v, idx) => {
        const [ex, ey] = toPx(v.x, v.y);
        return `<g class="st-handle" data-vec-idx="${idx}" transform="translate(${ex.toFixed(1)}, ${ey.toFixed(1)})">
          <circle r="13" fill="transparent"/>
          <circle r="6" fill="#fff" stroke="${v.color || '#6858d6'}" stroke-width="2.6" class="st-handle-dot"/>
        </g>`;
      })
      .join('');

    this.host.innerHTML = `
      <div class="st-head">
        <div><strong class="st-title">${escapeHtml(s.title || 'Interactive Vectors')}</strong><span class="st-sub">${escapeHtml(s.subtitle || 'Drag any arrowhead directly on the plane')}</span></div>
        <span class="st-badge">INTERACTIVE</span>
      </div>
      <svg class="st-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="${escapeHtml(s.title || 'Vector graph')}">
        <defs>${defs}</defs>
        ${this._gridSvg(proj, step, step)}
        ${overlay}
        ${baseArrows}
        ${handles}
      </svg>
      <div class="st-readout">${readout}</div>
      ${controlsHtml}
    `;

    const svg = this.host.querySelector('svg');
    // Bind draggable vector tips
    svg.querySelectorAll('.st-handle').forEach((g) => {
      g.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const idx = Number(g.dataset.vecIdx);
        const v = this.state.vectors[idx];
        const orig = { x: v.x, y: v.y };
        svg.setPointerCapture(e.pointerId);
        const onMove = (me) => {
          const [px, py] = this._svgCoordsFromPointer(svg, me);
          const [mx, my] = toMath(px, py);
          this.state.hideResult = false;
          v.x = clamp(snap(mx, me.shiftKey ? 0.1 : 0.5), -span + 0.5, span - 0.5);
          v.y = clamp(snap(my, me.shiftKey ? 0.1 : 0.5), -span + 0.5, span - 0.5);
          this.render();
        };
        const onUp = () => {
          svg.removeEventListener('pointermove', onMove);
          svg.removeEventListener('pointerup', onUp);
          if (v.x !== orig.x || v.y !== orig.y) {
            this.onInteraction(this._buildVectorDragSummary(v, orig));
          }
        };
        svg.addEventListener('pointermove', onMove);
        svg.addEventListener('pointerup', onUp);
      });
    });

    // Bind sliders
    this.host.querySelectorAll('input[type="range"]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const val = Number(inp.value);
        if (inp.dataset.slider === 'scalar') this.state.scalar = val;
        else if (inp.dataset.slider === 'c1') this.state.scalars = { ...this.state.scalars, c1: val };
        else if (inp.dataset.slider === 'c2') this.state.scalars = { ...this.state.scalars, c2: val };
        this.render();
      });
      inp.addEventListener('change', () => {
        const val = Number(inp.value);
        const key = inp.dataset.slider;
        this.onInteraction({
          kind: 'slider',
          summary: `Slider ${key} moved to ${fmtNum(val)}`,
          boardText: `[board] The learner slid ${key} to ${fmtNum(val)} on ${this.state.title}.`,
        });
      });
    });
  }

  _buildVectorDragSummary(v, orig) {
    const mode = this.state.mode;
    const vecs = this.state.vectors;
    let extra = '';
    if (mode === 'addition' && vecs.length >= 2) {
      extra = ` New sum a + b = (${fmtNum(vecs[0].x + vecs[1].x)}, ${fmtNum(vecs[0].y + vecs[1].y)}).`;
    } else if (mode === 'dot' && vecs.length >= 2) {
      const dot = vecs[0].x * vecs[1].x + vecs[0].y * vecs[1].y;
      extra = ` New dot product a · b = ${fmtNum(dot)}${Math.abs(dot) < 1e-6 ? ' (perpendicular / 90 degrees!)' : ''}.`;
    }
    return {
      kind: 'vector_drag',
      summary: `Dragged ${v.label} → (${fmtNum(v.x)}, ${fmtNum(v.y)})`,
      boardText: `[board] The learner dragged vector ${v.label} from (${fmtNum(orig.x)}, ${fmtNum(orig.y)}) to (${fmtNum(v.x)}, ${fmtNum(v.y)}).${extra}`,
    };
  }

  // ── 2. CROSSING LINES & DRAGGABLE FLAT LINE (Signature PDF Demo!) ───────

  _renderLines() {
    const s = this.state;
    const lines = s.lines || [];
    const bounds = s.bounds || { xMin: -2, xMax: 10, yMin: -4, yMax: 30 };
    const proj = this._projector(bounds);
    const { toPx, toMath } = proj;

    const stepX = Math.max(1, Math.round((bounds.xMax - bounds.xMin) / 8));
    const stepY = Math.max(1, Math.round((bounds.yMax - bounds.yMin) / 7));

    // Recompute live intersection
    let inter = null;
    if (lines.length >= 2) {
      const [l1, l2] = lines;
      const dm = l1.m - l2.m;
      if (Math.abs(dm) > 1e-6) {
        const xi = (l2.b - l1.b) / dm;
        const yi = l1.m * xi + l1.b;
        inter = { x: xi, y: yi };
      }
    }
    s.intersection = inter;

    const lineSvg = lines
      .map((ln, idx) => {
        const yLeft = ln.m * bounds.xMin + ln.b;
        const yRight = ln.m * bounds.xMax + ln.b;
        const [x1, y1] = toPx(bounds.xMin, yLeft);
        const [x2, y2] = toPx(bounds.xMax, yRight);
        const color = ln.color || (idx === 0 ? '#6858d6' : '#0e8a8a');
        let handle = '';
        if (ln.draggable) {
          const hxMath = clamp(inter ? inter.x + (bounds.xMax - bounds.xMin) * 0.2 : (bounds.xMin + bounds.xMax) * 0.6, bounds.xMin + 1, bounds.xMax - 1.5);
          const hyMath = ln.m * hxMath + ln.b;
          const [hx, hy] = toPx(hxMath, clamp(hyMath, bounds.yMin + 1, bounds.yMax - 1));
          const lbl = Math.abs(ln.m) < 1e-6 ? `↕ y = ${fmtNum(ln.b)}` : `↕ b = ${fmtNum(ln.b)}`;
          handle = `
            <g class="st-line-handle" data-line-idx="${idx}" transform="translate(${hx.toFixed(1)}, ${hy.toFixed(1)})">
              <rect x="-42" y="-13" width="84" height="26" rx="13" fill="#0e8a8a" stroke="#fff" stroke-width="2" class="st-pill-handle"/>
              <text x="0" y="4" text-anchor="middle" fill="#fff" font-size="11" font-weight="700">${escapeHtml(lbl)}</text>
            </g>`;
        }
        return `
          <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
            stroke="${color}" stroke-width="${ln.draggable ? 3.2 : 3}" stroke-linecap="round"/>
          ${handle}
        `;
      })
      .join('');

    let interSvg = '';
    let readout = 'Parallel lines — no intersection';
    if (inter) {
      const [ix, iy] = toPx(inter.x, inter.y);
      const [, axY] = toPx(0, clamp(0, bounds.yMin, bounds.yMax));
      const pillY = clamp(axY - 26, PAD + 6, SVG_H - PAD - 24);
      const pillX = clamp(ix - 30, PAD + 4, SVG_W - PAD - 64);
      interSvg = `
        <line x1="${ix.toFixed(1)}" y1="${iy.toFixed(1)}" x2="${ix.toFixed(1)}" y2="${axY.toFixed(1)}" stroke="#d97724" stroke-dasharray="4 4" stroke-width="2"/>
        <circle cx="${ix.toFixed(1)}" cy="${iy.toFixed(1)}" r="7" fill="#d97724" stroke="#fff" stroke-width="2.5"/>
        <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="62" height="21" rx="6" fill="#fff3e2" stroke="#f0c080"/>
        <text x="${(pillX + 31).toFixed(1)}" y="${(pillY + 14.5).toFixed(1)}" text-anchor="middle" fill="#b45a10" font-size="11" font-weight="800">x = ${fmtNum(inter.x)}</text>
      `;
      const l2 = lines[1];
      if (l2 && Math.abs(l2.m) < 1e-6) {
        readout = `<span>${escapeHtml(lines[0].label)}</span> crosses <span>y = ${fmtNum(l2.b)}</span> at <strong>x = ${fmtNum(inter.x)}</strong>`;
      } else {
        readout = `Crossing point: <strong>(${fmtNum(inter.x)}, ${fmtNum(inter.y)})</strong>`;
      }
    }

    this.host.innerHTML = `
      <div class="st-head">
        <div><strong class="st-title">${escapeHtml(s.title || 'Crossing Lines')}</strong><span class="st-sub">${escapeHtml(s.subtitle || 'Drag the teal handle up or down!')}</span></div>
        <span class="st-badge">DRAG LINE</span>
      </div>
      <svg class="st-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="Interactive line graph">
        <defs><clipPath id="stage-clip"><rect x="${PAD}" y="${PAD}" width="${SVG_W - PAD * 2}" height="${SVG_H - PAD * 2}"/></clipPath></defs>
        ${this._gridSvg(proj, stepX, stepY)}
        <g clip-path="url(#stage-clip)">${lineSvg}${interSvg}</g>
      </svg>
      <div class="st-readout">${readout}</div>
    `;

    const svg = this.host.querySelector('svg');
    svg.querySelectorAll('.st-line-handle').forEach((g) => {
      g.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const idx = Number(g.dataset.lineIdx);
        const ln = this.state.lines[idx];
        const origB = ln.b;
        const [, startPy] = this._svgCoordsFromPointer(svg, e);
        const [, startMy] = toMath(0, startPy);
        svg.setPointerCapture(e.pointerId);
        const onMove = (me) => {
          const [, py] = this._svgCoordsFromPointer(svg, me);
          const [, my] = toMath(0, py);
          const delta = my - startMy;
          const stepSnap = me.shiftKey ? 0.25 : 1;
          ln.b = clamp(snap(origB + delta, stepSnap), bounds.yMin + 1, bounds.yMax - 1);
          if (Math.abs(ln.m) < 1e-6) ln.label = `y = ${fmtNum(ln.b)}`;
          this.render();
        };
        const onUp = () => {
          svg.removeEventListener('pointermove', onMove);
          svg.removeEventListener('pointerup', onUp);
          if (ln.b !== origB) {
            const xTxt = this.state.intersection ? `x = ${fmtNum(this.state.intersection.x)}` : 'no crossing';
            const yTxt = fmtNum(ln.b);
            this.onInteraction({
              kind: 'line_drag',
              summary: `Moved line to y = ${yTxt} → ${xTxt}`,
              boardText: `[board] The learner dragged the line from ${fmtNum(origB)} to ${yTxt}. The crossing with ${this.state.lines[0]?.label || 'the line'} moved to ${xTxt}.`,
              newB: ln.b,
              intersection: this.state.intersection,
            });
          }
        };
        svg.addEventListener('pointermove', onMove);
        svg.addEventListener('pointerup', onUp);
      });
    });
  }

  // ── 3. 2D LINEAR TRANSFORMATION + DRAGGABLE î & ĵ + EIGENLINES ──────────

  _renderMatrixTransform() {
    const s = this.state;
    const [[a, b], [c, d]] = s.matrix || [[2, 1], [0, 1.5]];
    const t = clamp(Number(s.t ?? 1), 0, 1);

    // Interpolated matrix M(t) = (1-t)I + tA
    const ma = (1 - t) * 1 + t * a;
    const mb = t * b;
    const mc = t * c;
    const md = (1 - t) * 1 + t * d;

    const det = a * d - b * c;
    const detT = ma * md - mb * mc;
    const span = Math.min(8, Math.max(4, Math.ceil(Math.max(Math.abs(a) + Math.abs(b), Math.abs(c) + Math.abs(d), 3.5) + 1)));
    const proj = this._projector({ xMin: -span, xMax: span, yMin: -span, yMax: span });
    const { toPx, toMath } = proj;

    const warp = (x, y) => [ma * x + mb * y, mc * x + md * y];

    // Warped gridlines
    const warpedLines = [];
    for (let k = -6; k <= 6; k += 1) {
      const [x1, y1] = toPx(...warp(k, -6));
      const [x2, y2] = toPx(...warp(k, 6));
      const [x3, y3] = toPx(...warp(-6, k));
      const [x4, y4] = toPx(...warp(6, k));
      const stroke = k === 0 ? '#8c7fe6' : '#c6bef2';
      const op = k === 0 ? 0.55 : 0.4;
      warpedLines.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-opacity="${op}" stroke-width="${k === 0 ? 1.8 : 1.1}"/>`);
      warpedLines.push(`<line x1="${x3.toFixed(1)}" y1="${y3.toFixed(1)}" x2="${x4.toFixed(1)}" y2="${y4.toFixed(1)}" stroke="${stroke}" stroke-opacity="${op}" stroke-width="${k === 0 ? 1.8 : 1.1}"/>`);
    }

    // Determinant parallelogram (transformed unit square!)
    const [p0x, p0y] = toPx(0, 0);
    const [pix, piy] = toPx(ma, mc);
    const [pjx, pjy] = toPx(mb, md);
    const [pijx, pijy] = toPx(ma + mb, mc + md);
    const polyFill = Math.abs(detT) < 1e-4 ? '#f59e0b' : detT < 0 ? '#e06c75' : '#0e8a8a';

    // Real eigenvectors (computed cleanly in JS for instant 60fps updates as user drags î, ĵ!)
    const tr = a + d;
    const disc = tr * tr - 4 * det;
    let eigenSvg = '';
    const eigLabels = [];
    if (disc >= 0) {
      const r = Math.sqrt(disc);
      const lams = [(tr + r) / 2, (tr - r) / 2];
      const uniqueLams = Math.abs(lams[0] - lams[1]) < 1e-4 ? [lams[0]] : lams;
      for (const lam of uniqueLams) {
        eigLabels.push(fmtNum(lam));
        if (s.showEigen) {
          let ex = b, ey = lam - a;
          if (Math.hypot(ex, ey) < 1e-5) { ex = lam - d; ey = c; }
          if (Math.hypot(ex, ey) < 1e-5) { ex = 1; ey = 0; }
          const n = Math.hypot(ex, ey);
          ex /= n; ey /= n;
          const [lx1, ly1] = toPx(-ex * span * 1.4, -ey * span * 1.4);
          const [lx2, ly2] = toPx(ex * span * 1.4, ey * span * 1.4);
          eigenSvg += `<line x1="${lx1}" y1="${ly1}" x2="${lx2}" y2="${ly2}" stroke="#d97724" stroke-width="2" stroke-dasharray="6 4" stroke-opacity="0.85"/>`;
        }
      }
    }

    // Extra test vectors v -> Av
    let extraSvg = '';
    for (const v of s.vectors || []) {
      const [vx, vy] = toPx(v.x, v.y);
      const [tx, ty] = toPx(...warp(v.x, v.y));
      extraSvg += `<line x1="${p0x}" y1="${p0y}" x2="${vx}" y2="${vy}" stroke="#8d86a8" stroke-dasharray="4 3" stroke-width="2.2" opacity="0.65"/>`;
      extraSvg += `<line x1="${p0x}" y1="${p0y}" x2="${tx}" y2="${ty}" stroke="#d97724" stroke-width="3.6" stroke-linecap="round" marker-end="url(#mt-amber)"/>`;
      extraSvg += `<text x="${tx + 10}" y="${ty - 6}" class="st-vec-lbl" fill="#d97724">A${escapeHtml(v.label || 'v')}</text>`;
    }

    const singular = Math.abs(det) < 1e-5;
    const detStatus = singular
      ? '<span class="is-amber">Collapsed! det = 0 (singular)</span>'
      : det < 0
        ? `<span class="is-amber">Orientation flipped · det = ${fmtNum(det)}</span>`
        : `<span class="is-emerald">Area × ${fmtNum(det)} · det = ${fmtNum(det)}</span>`;

    this.host.innerHTML = `
      <div class="st-head">
        <div><strong class="st-title">${escapeHtml(s.title || '2D Linear Transformation')}</strong><span class="st-sub">${escapeHtml(s.subtitle || 'Drag î or ĵ to warp space live')}</span></div>
        <div class="st-head-actions">
          <button type="button" class="st-mini-btn ${s.showEigen ? 'active' : ''}" data-action="eigen">λ Eigenlines</button>
          <button type="button" class="st-mini-btn" data-action="animate">▶ Morph</button>
        </div>
      </div>
      <svg class="st-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="2D linear transformation grid">
        <defs>
          <clipPath id="mt-clip"><rect x="${PAD}" y="${PAD}" width="${SVG_W - PAD * 2}" height="${SVG_H - PAD * 2}"/></clipPath>
          <marker id="mt-teal" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0.5 L8.5 4.5 L0 8.5 Z" fill="#0e8a8a"/></marker>
          <marker id="mt-coral" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0.5 L8.5 4.5 L0 8.5 Z" fill="#c84b7d"/></marker>
          <marker id="mt-amber" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0.5 L8.5 4.5 L0 8.5 Z" fill="#d97724"/></marker>
        </defs>
        ${this._gridSvg(proj, 1, 1)}
        <g clip-path="url(#mt-clip)">
          ${warpedLines.join('')}
          ${eigenSvg}
          <polygon points="${p0x},${p0y} ${pix},${piy} ${pijx},${pijy} ${pjx},${pjy}" fill="${polyFill}" fill-opacity="0.2" stroke="${polyFill}" stroke-width="1.6" stroke-opacity="0.65"/>
          ${extraSvg}
          <line x1="${p0x}" y1="${p0y}" x2="${pix}" y2="${piy}" stroke="#0e8a8a" stroke-width="3.6" stroke-linecap="round" marker-end="url(#mt-teal)"/>
          <line x1="${p0x}" y1="${p0y}" x2="${pjx}" y2="${pjy}" stroke="#c84b7d" stroke-width="3.6" stroke-linecap="round" marker-end="url(#mt-coral)"/>
          <text x="${pix + 11}" y="${piy - 7}" class="st-vec-lbl" fill="#0e8a8a">î (${fmtNum(a)}, ${fmtNum(c)})</text>
          <text x="${pjx + 11}" y="${pjy - 7}" class="st-vec-lbl" fill="#c84b7d">ĵ (${fmtNum(b)}, ${fmtNum(d)})</text>
        </g>
        <g class="st-handle" data-basis="i" transform="translate(${pix.toFixed(1)}, ${piy.toFixed(1)})">
          <circle r="14" fill="transparent"/><circle r="6" fill="#fff" stroke="#0e8a8a" stroke-width="2.8" class="st-handle-dot"/>
        </g>
        <g class="st-handle" data-basis="j" transform="translate(${pjx.toFixed(1)}, ${pjy.toFixed(1)})">
          <circle r="14" fill="transparent"/><circle r="6" fill="#fff" stroke="#c84b7d" stroke-width="2.8" class="st-handle-dot"/>
        </g>
      </svg>
      <div class="st-readout">
        <span>A = [[${fmtNum(a)}, ${fmtNum(b)}], [${fmtNum(c)}, ${fmtNum(d)}]]</span> · ${detStatus}${eigLabels.length ? ` · <span>λ = ${eigLabels.join(', ')}</span>` : ''}
      </div>
      <div class="st-slider-row">
        <label>Transform <strong>t = ${Math.round(t * 100)}%</strong></label>
        <input type="range" min="0" max="1" step="0.02" value="${t}" data-slider="morph">
      </div>
    `;

    const svg = this.host.querySelector('svg');
    // Drag basis vectors î and ĵ!
    svg.querySelectorAll('.st-handle').forEach((g) => {
      g.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const basis = g.dataset.basis;
        this.state.t = 1;
        const orig = JSON.stringify(this.state.matrix);
        svg.setPointerCapture(e.pointerId);
        const onMove = (me) => {
          const [px, py] = this._svgCoordsFromPointer(svg, me);
          const [mx, my] = toMath(px, py);
          const nx = clamp(snap(mx, me.shiftKey ? 0.1 : 0.5), -span + 0.5, span - 0.5);
          const ny = clamp(snap(my, me.shiftKey ? 0.1 : 0.5), -span + 0.5, span - 0.5);
          if (basis === 'i') {
            this.state.matrix[0][0] = nx;
            this.state.matrix[1][0] = ny;
          } else {
            this.state.matrix[0][1] = nx;
            this.state.matrix[1][1] = ny;
          }
          this.render();
        };
        const onUp = () => {
          svg.removeEventListener('pointermove', onMove);
          svg.removeEventListener('pointerup', onUp);
          if (JSON.stringify(this.state.matrix) !== orig) {
            const [[na, nb], [nc, nd]] = this.state.matrix;
            const newDet = na * nd - nb * nc;
            this.onInteraction({
              kind: 'matrix_drag',
              summary: `Warped ${basis === 'i' ? 'î' : 'ĵ'} → det(A) = ${fmtNum(newDet)}`,
              boardText: `[board] The learner dragged basis vector ${basis === 'i' ? 'i-hat' : 'j-hat'} on the transformation grid. The matrix is now [[${fmtNum(na)}, ${fmtNum(nb)}], [${fmtNum(nc)}, ${fmtNum(nd)}]] with determinant ${fmtNum(newDet)}${Math.abs(newDet) < 1e-5 ? ' (collapsed onto a line — singular!)' : ''}.`,
              matrix: this.state.matrix,
              det: newDet,
            });
          }
        };
        svg.addEventListener('pointermove', onMove);
        svg.addEventListener('pointerup', onUp);
      });
    });

    // Morph slider
    const slider = this.host.querySelector('input[data-slider="morph"]');
    slider?.addEventListener('input', () => {
      this.state.t = Number(slider.value);
      this.render();
    });

    // Eigen toggle
    this.host.querySelector('[data-action="eigen"]')?.addEventListener('click', () => {
      this.state.showEigen = !this.state.showEigen;
      this.render();
    });

    // Smooth morph animation button
    this.host.querySelector('[data-action="animate"]')?.addEventListener('click', () => {
      if (this._animFrame) cancelAnimationFrame(this._animFrame);
      const start = performance.now();
      const duration = 1200;
      const tick = (now) => {
        const p = Math.min(1, (now - start) / duration);
        // Smooth ease-in-out
        this.state.t = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        this.render();
        if (p < 1) this._animFrame = requestAnimationFrame(tick);
      };
      this.state.t = 0;
      this._animFrame = requestAnimationFrame(tick);
    });
  }

  // ── 4. MATRIX CALCULATOR / SPOTLIGHT STAGE ───────────────────────────────

  _renderMatrixCalc() {
    const s = this.state;
    const mats = s.matrices || [];
    const activeRow = s.activeRow ?? 0;
    const activeCol = s.activeCol ?? 0;

    const renderMat = (mat, mIdx) => {
      const rows = mat.length;
      const cols = mat[0]?.length || 1;
      const cells = mat
        .map((row, r) =>
          row
            .map((val, c) => {
              const hl =
                (mIdx === 0 && r === activeRow) ||
                (mIdx === 1 && c === activeCol) ||
                (mats.length === 1 && r === activeRow);
              return `<button type="button" class="mc-cell ${hl ? 'hl' : ''}" data-m="${mIdx}" data-r="${r}" data-c="${c}">${escapeHtml(val)}</button>`;
            })
            .join(''),
        )
        .join('');
      return `<div class="mc-mat" style="--cols:${cols}"><span class="m-br m-br-l"></span><div class="mc-grid">${cells}</div><span class="m-br m-br-r"></span></div>`;
    };

    let dotExplain = '';
    if (mats.length === 2 && mats[0][activeRow] && mats[1].length === mats[0][activeRow].length) {
      const row = mats[0][activeRow];
      const col = mats[1].map((r) => r[activeCol]);
      const terms = row.map((v, i) => `(${v} × ${col[i]})`).join(' + ');
      dotExplain = `Row ${activeRow + 1} · Col ${activeCol + 1} = ${terms}`;
    }

    this.host.innerHTML = `
      <div class="st-head">
        <div><strong class="st-title">${escapeHtml(s.title || 'Matrix Structure')}</strong><span class="st-sub">${escapeHtml(s.caption || 'Click any entry to spotlight its row or column')}</span></div>
        <span class="st-badge">MATRIX</span>
      </div>
      <div class="mc-stage">
        ${mats.map((m, idx) => (idx > 0 && s.operator ? `<span class="mc-op">${escapeHtml(s.operator)}</span>` : '') + renderMat(m, idx)).join('')}
      </div>
      <div class="st-readout">${escapeHtml(dotExplain || s.caption || 'Tap cells to highlight rows and columns.')}</div>
    `;

    this.host.querySelectorAll('.mc-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = Number(btn.dataset.m);
        if (m === 0) this.state.activeRow = Number(btn.dataset.r);
        else this.state.activeCol = Number(btn.dataset.c);
        this.render();
      });
    });
  }

  // ── 5. DYNAMIC ALGEBRAIC BALANCE SCALE ───────────────────────────────────

  _renderBalance() {
    const s = this.state;
    const tilt = clamp(Number(s.tilt ?? 0), -12, 12);
    const balanced = Math.abs(tilt) < 0.5;
    this.host.innerHTML = `
      <div class="st-head">
        <div><strong class="st-title">${escapeHtml(s.title || 'Equation Balance')}</strong><span class="st-sub">Whatever you do to one side, do to the other.</span></div>
        <span class="st-badge">${balanced ? 'BALANCED' : 'CHECK SIDES'}</span>
      </div>
      <svg class="st-svg" viewBox="0 0 360 250" role="img" aria-label="Equation balance scale">
        <circle cx="180" cy="122" r="96" fill="${balanced ? '#f3f0ff' : '#fff6e8'}"/>
        <line x1="180" y1="62" x2="180" y2="205" stroke="#9b8fda" stroke-width="5" stroke-linecap="round"/>
        <line x1="120" y1="205" x2="240" y2="205" stroke="#9b8fda" stroke-width="6" stroke-linecap="round"/>
        <polygon points="180,55 168,78 192,78" fill="#7063d9"/>
        <g transform="rotate(${tilt}, 180, 74)" style="transition: transform 360ms ease">
          <line x1="76" y1="74" x2="284" y2="74" stroke="#6858d6" stroke-width="5" stroke-linecap="round"/>
          <line x1="94" y1="74" x2="66" y2="146" stroke="#a79ae2" stroke-width="2.2"/>
          <line x1="94" y1="74" x2="122" y2="146" stroke="#a79ae2" stroke-width="2.2"/>
          <rect x="44" y="146" width="100" height="36" rx="10" fill="#fff" stroke="#6858d6" stroke-width="2.4"/>
          <text x="94" y="169" text-anchor="middle" fill="#463a94" font-size="16" font-weight="800">${escapeHtml(s.lhs || '')}</text>
          <line x1="266" y1="74" x2="238" y2="146" stroke="#a79ae2" stroke-width="2.2"/>
          <line x1="266" y1="74" x2="294" y2="146" stroke="#a79ae2" stroke-width="2.2"/>
          <rect x="216" y="146" width="100" height="36" rx="10" fill="#fff" stroke="#0e8a8a" stroke-width="2.4"/>
          <text x="266" y="169" text-anchor="middle" fill="#0b6e6e" font-size="16" font-weight="800">${escapeHtml(s.rhs || '')}</text>
        </g>
      </svg>
      <div class="st-readout"><strong>${escapeHtml(s.lhs || '')} = ${escapeHtml(s.rhs || '')}</strong></div>
    `;
  }

  // ── 6. CURVE PLOTTER + DRAGGABLE TANGENT POINT (Explore & Calculus!) ────

  _renderCurve() {
    const s = this.state;
    const pts = s.points || [];
    const bounds = s.bounds || { xMin: -5, xMax: 5, yMin: -5, yMax: 10 };
    const proj = this._projector(bounds);
    const { toPx, toMath } = proj;

    const polyPoints = pts.map(([x, y]) => toPx(x, y).map((v) => v.toFixed(1)).join(',')).join(' ');
    // Find closest sampled point to x0 for live tangent rendering
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const d = Math.abs(pts[i][0] - Number(s.x0 ?? 1));
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    const [x0, y0] = pts[bestIdx] || [0, 0];
    const prev = pts[Math.max(0, bestIdx - 1)] || [x0 - 0.1, y0];
    const next = pts[Math.min(pts.length - 1, bestIdx + 1)] || [x0 + 0.1, y0];
    const slope = Math.abs(next[0] - prev[0]) > 1e-6 ? (next[1] - prev[1]) / (next[0] - prev[0]) : Number(s.slope0 ?? 0);

    const [px0, py0] = toPx(x0, y0);
    let tangentSvg = '';
    if (s.showTangent !== false) {
      const tx1 = x0 - 2.2, ty1 = y0 + slope * -2.2;
      const tx2 = x0 + 2.2, ty2 = y0 + slope * 2.2;
      const [a, b] = toPx(tx1, ty1);
      const [c, d] = toPx(tx2, ty2);
      tangentSvg = `<line x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}" stroke="#0e8a8a" stroke-width="2.8" stroke-dasharray="6 4"/>`;
    }

    const stepX = Math.max(1, Math.round((bounds.xMax - bounds.xMin) / 8));
    const stepY = Math.max(1, Math.round((bounds.yMax - bounds.yMin) / 6));

    this.host.innerHTML = `
      <div class="st-head">
        <div><strong class="st-title">${escapeHtml(s.title || 'Function Explorer')}</strong><span class="st-sub">${escapeHtml(s.subtitle || 'Drag the point along the curve')}</span></div>
        <span class="st-badge">CURVE</span>
      </div>
      <svg class="st-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="Function plot">
        <defs><clipPath id="cv-clip"><rect x="${PAD}" y="${PAD}" width="${SVG_W - PAD * 2}" height="${SVG_H - PAD * 2}"/></clipPath></defs>
        ${this._gridSvg(proj, stepX, stepY)}
        <g clip-path="url(#cv-clip)">
          <polyline points="${polyPoints}" fill="none" stroke="#6858d6" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
          ${tangentSvg}
          <g class="st-handle" data-curve-pt="1" transform="translate(${px0.toFixed(1)}, ${py0.toFixed(1)})">
            <circle r="15" fill="transparent"/>
            <circle r="6.5" fill="#d97724" stroke="#fff" stroke-width="2.6" class="st-handle-dot"/>
          </g>
        </g>
      </svg>
      <div class="st-readout">
        <span>f(${fmtNum(x0)}) = <strong>${fmtNum(y0)}</strong></span> · <span>Slope f'(${fmtNum(x0)}) ≈ <strong>${fmtNum(slope)}</strong></span>
      </div>
    `;

    const svg = this.host.querySelector('svg');
    const handle = svg.querySelector('.st-handle');
    handle?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const origX = x0;
      svg.setPointerCapture(e.pointerId);
      const onMove = (me) => {
        const [px] = this._svgCoordsFromPointer(svg, me);
        const [mx] = toMath(px, 0);
        this.state.x0 = clamp(snap(mx, 0.25), bounds.xMin, bounds.xMax);
        this.render();
      };
      const onUp = () => {
        svg.removeEventListener('pointermove', onMove);
        svg.removeEventListener('pointerup', onUp);
        if (this.state.x0 !== origX) {
          this.onInteraction({
            kind: 'curve_drag',
            summary: `Moved point to x = ${fmtNum(this.state.x0)}`,
            boardText: `[board] The learner dragged the point on ${this.state.title} to x = ${fmtNum(this.state.x0)}, where f(x) ≈ ${fmtNum(y0)} and tangent slope f'(x) ≈ ${fmtNum(slope)}.`,
          });
        }
      };
      svg.addEventListener('pointermove', onMove);
      svg.addEventListener('pointerup', onUp);
    });
  }
}
