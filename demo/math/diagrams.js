const range = n => Array.from({ length: n }, (_, i) => i);
export const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const svg = (box, label, body) => `<svg class="diagram" viewBox="${box}" role="img" aria-label="${label}">${body}</svg>`;
const plus = n => n > 0 ? "+" + n : String(n).replace("-", "−");
const dot = (x, y, r = 5) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const label = (x, y, text, cls = "") => `<text x="${x}" y="${y}" class="${cls}">${text}</text>`;

// Screen and pointer coordinates share the same grid and SVG transform.
const X = x => 40 + x * 50;
const Y = y => 320 - y * 50;
export function graphPoint(svg, clientX, clientY) {
  const point = new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM().inverse());
  return {
    u: Math.max(1, Math.min(6, Math.round((point.x - X(0)) / 50))),
    v: Math.max(1, Math.min(5, Math.round((Y(0) - point.y) / 50))),
  };
}

export function graph({ x, y, u, v }) {
  const a = X(x), b = Y(y), c = X(u), d = Y(v);
  const dx = c - a, dy = d - b;
  const length = Math.hypot(dx, dy);
  const ex = 44 * dx / length, ey = 44 * dy / length;
  const right = dx >= 0 ? 1 : -1;
  const up = dy <= 0 ? -1 : 1;
  // Put B on the open side of the line when its label would cover a short rise.
  const labelSide = Math.abs(dy) === 50 ? -1 : 1;
  const figure = svg("0 0 440 360", `A at ${x}, ${y}. B at ${u}, ${v}. Run ${u-x}, rise ${v-y}.`, `
    <g class="grid">
      ${range(7).map(i => `<path d="M${X(i+1)} 20V320"/>${label(X(i+1), 343, i+1)}`).join("")}
      ${range(6).map(i => `<path d="M40 ${Y(i+1)}H390"/>${label(20, Y(i+1)+5, i+1)}`).join("")}
      ${label(22,342,0)}
      <path class="axis" d="M40 9V320H407 M34 16l6-7 6 7 M400 314l7 6-7 6"/>
      ${label(426,325,"x","variable")}${label(60,14,"y","variable")}
    </g>
    <path class="shade" d="M${a} ${b}H${c}V${d}Z"/>
    <path class="trace line" pathLength="1" d="M${a-ex} ${b-ey}L${c+ex} ${d+ey}"/>
    ${dx && dy ? `<path class="corner" d="M${c-11*right} ${b}v${11*up}h${11*right}"/>
      <path class="trace run" pathLength="1" d="M${a} ${b}H${c}"/>
      <path class="trace rise" pathLength="1" d="M${c} ${b}V${d}"/>` : ""}
    ${dx ? label((a+c)/2, b-up*25+6, "run " + plus(u-x), "hand run appear") : ""}
    ${dy ? label(c + 46*right, (b+d)/2+6, "rise " + plus(v-y), "hand rise appear") : ""}
    <g class="points">${dot(a,b,6)}${dot(c,d,7)}</g>
    ${label(a-17*right,b+21*up+5,"A","point-label")}
    ${label(c+17*right*labelSide,d-21*up*labelSide+5,"B","point-label")}`);
  return `<div class="plot">${figure}
    <button class="handle" aria-label="Move point B, now ${u}, ${v}. Use arrow keys or drag." style="left:${c/440*100}%;top:${d/360*100}%"></button>
    </div><div class="tip">${icon("drag")}Drag B to change the slope</div>`;
}

export function numberLine(a, b, axis) {
  const pos = i => i * 44 + 16;
  const sign = Math.sign(b-a);
  return svg("0 0 342 115", `${axis} changes by ${b-a} from ${a} to ${b}`, `
    <path class="axis" d="M8 70H334"/>
    ${range(8).map(n => `<path class="axis" d="M${pos(n)} 65v10"/>${label(pos(n),99,n)}`).join("")}
    <g class="${axis}">
      ${sign ? `<path class="trace" pathLength="1" d="M${pos(a)} 70V48H${pos(b)}"/>
      <path class="appear" d="M${pos(b)-sign*8} 41l${sign*8} 7 ${-sign*8} 7"/>` : ""}
      ${dot(pos(a),70)}${dot(pos(b),70)}
      ${label((pos(a)+pos(b))/2,32,plus(b-a),"hand appear")}
    </g>`);
}

export function squares(a, b) {
  // Build an outward square on each side of the right triangle.
  const unit = 284 / (2 * Math.max(a,b) + Math.min(a,b));
  const w = a * unit, h = b * unit;
  const size = w+h+Math.max(w,h);
  return svg(`${-h-15} ${-h-w-15} ${size+30} ${size+30}`, `Right triangle with legs ${a} and ${b}, squares on each side`, `
    <g class="tiles">
      <path class="x trace" pathLength="1" d="M0 0H${w}v${w}H0Z"/>
      <path class="y trace" pathLength="1" d="M0 0V${-h}h${-h}V0Z"/>
      <path class="line trace" pathLength="1" d="M0 ${-h}l${w} ${h} ${h} ${-w} ${-w} ${-h}Z"/>
    </g>
    <path class="axis" d="M0 -7h7v7"/>
    ${label(w/2,Math.max(22,w/2+6),a+"²","hand x")}
    ${label(-Math.max(13,h/2),-h/2+6,b+"²","hand y")}
    ${label((w+h)/2,-(w+h)/2+6,"c²","hand line")}`);
}
