import { predict } from "./network.js";

export const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const range = n => Array.from({length:n}, (_, i) => i);
const row = (i, n) => 120 + (i-(n-1)/2) * 210/(n-1);
const pct = p => p > .9995 ? ">99.9%" : p < .0005 ? "<0.1%" : (p*100).toFixed(1) + "%";

function wiring(h, p, x, width) {
  const rows = range(8).map(i => Math.max(...x.slice(8*i, 8*i+8)));
  const a = width ? h.map(v => v / Math.max(...h, 1)) : [];
  const columns = width ? [rows, a, p] : [rows, p];
  const xs = width ? [14, 165, 316] : [14, 316];
  const colors = ["var(--mint)", ...(width ? ["var(--purple)"] : []), "var(--gold)"];
  const edges = [], dots = [];
  columns.forEach((col, k) => {
    const next = columns[k+1];
    col.forEach((v,i) => {
      const y = row(i, col.length);
      if (next) next.forEach((target,j) => {
        const z = row(j, next.length);
        const mid = (xs[k]+xs[k+1])/2;
        const power = v*target;
        edges.push(`<path d="M${xs[k]} ${y} C${mid} ${y}, ${mid} ${z}, ${xs[k+1]} ${z}"
          stroke="${colors[k]}" opacity="${.06 + .62*power}" stroke-width="${.7+power}"/>`);
      });
      dots.push(`<circle cx="${xs[k]}" cy="${y}" r="${col.length > 20 ? 2.8 : 5.2}" fill="#151b27" stroke="${colors[k]}" stroke-width="1.4"/>
        <circle cx="${xs[k]}" cy="${y}" r="${col.length > 20 ? 2.7 : 5}" fill="${colors[k]}" opacity="${v}"/>`);
    });
  });
  return `<svg viewBox="0 0 330 240" class="wires" role="img" aria-label="Eight groups of eight pixels feed ${width ? width+' hidden units and then' : 'directly into'} ten outputs. Brighter nodes are more active.">
    <g fill="none">${edges.join("")}</g>${dots.join("")}</svg>`;
}

// The logit gap is a bias difference plus one term per hidden unit
// (per pixel in a linear model). Trace the largest term in magnitude.
function explain(model, x, {h, scores, p}, [winner, rival]) {
  const {width, w, b, v, c} = model;
  const largest = terms => terms.map(Math.abs).indexOf(Math.max(...terms.map(Math.abs)));
  const n = h.length;
  const terms = h.map((a,i) => a*(v[winner*n+i]-v[rival*n+i]));
  const unit = largest(terms);
  const inputTerms = width ? x.map((a,i) => a*w[unit*64+i]) : terms;
  const pixel = width ? largest(inputTerms) : unit;
  const r = Math.floor(pixel/8), col = pixel%8;
  const f = x => (+x.toFixed(3)).toString().replace("-", "−");
  const firstWeight = width ? w[unit*64+pixel] : v[winner*64+pixel];
  const name = width ? "hidden neuron "+(unit+1) : "digit "+winner;
  const delta = terms[unit];
  const remainder = scores[winner]-scores[rival]-delta;
  const before = width ? inputTerms.reduce((s,t)=>s+t,b[unit]) : scores[winner];
  const position = row(winner,10);
  const steps = [
    {
      title:"Read one pixel",
      body:"Row "+(r+1)+", column "+(col+1)+" has "+(x[pixel]*16)+" inked squares out of 16. Its input is "+x[pixel]+". Follow it into "+name+".",
      path: width ? [14,row(r,8),165,row(unit,n)] : [14,row(r,8),316,position],
    },
    {
      title:width ? "Activate "+name : "Add the votes for "+winner,
      body:"This pixel contributes "+x[pixel]+" × "+f(firstWeight)+" ≈ "+f(x[pixel]*firstWeight)+". Adding all 64 products and bias "+f(width ? b[unit] : c[winner])+" gives "+f(before)+"."+
        (width ? " ReLU sends "+f(h[unit])+" onward." : " That is the raw score for "+winner+"."),
      path: width ? [165,row(unit,n),316,position] : [14,row(r,8),316,position],
    },
    {
      title:"Why "+winner+" over "+rival+"?",
      body:"Their scores are "+f(scores[winner])+" and "+f(scores[rival])+". "+
        (delta === 0 ? "The bias difference accounts for the gap." :
        "The strongest vote in that comparison comes from "+(width ? name : "the outlined pixel")+". It favors "+(delta > 0 ? winner : rival)+" by "+f(Math.abs(delta))+" score units. Together, the other contributions and biases favor "+(remainder > 0 ? winner : rival)+" by "+f(Math.abs(remainder))+".")+
        " Softmax compares all ten scores and gives "+winner+" a share of "+pct(p[winner])+".",
    }
  ];
  return {pixel,steps};
}

export function drawLab(root, model, samples, update) {
  let pixels, sample = 0, source, pointer, last, replace = true;
  const width = model.width;
  root.innerHTML = `
    <div class="instrument">
      <div class="input-column">
        <h3>Input <small>8 × 8</small></h3>
        <canvas width="512" height="512" tabindex="0" aria-label="Draw a digit. Use arrow keys to move, Space to toggle a cell."></canvas>
      </div>
      <div class="network-column"><h3>${width ? 'Hidden layer <small>'+width+' neurons</small>' : 'Linear model'}</h3><div class="network"></div></div>
      <div class="output-column"><h3>Prediction</h3><div class="prediction" aria-live="polite"></div></div>
    </div>
    <div class="toolbar">
      <button class="sample">${icon("shuffle")}New sample</button>
      <button class="clear">Clear</button>
      <button class="trace" aria-expanded="false">Trace this guess</button>
      <label><input type="checkbox"> Pixel values</label>
      <span class="source"></span>
    </div>
    <div class="trace-panel" hidden>
      <div role="status"></div>
      <div class="actions"><button class="back">Back</button><button class="forward primary"></button></div>
    </div>
    <details><summary>How to read this diagram</summary>
      <p>The left dots group the 64 inputs by row. Each shows the brightest cell in that row. ${width ? "Purple dots show the relative strengths of the hidden activations." : "This model skips the hidden layer."} Each gold dot represents a digit from 0 at the top to 9 at the bottom. Lines illustrate connections, with brighter lines between more active groups. The bars show the three highest softmax probabilities.</p>
      <p>Draw with a mouse or finger, or focus the grid and use arrow keys and Space. The first stroke replaces the sample. Clear to start over. Try a tall digit near the middle.</p>
    </details>`;
  const canvas = root.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const values = root.querySelector("input");
  const trace = root.querySelector(".trace");
  const panel = root.querySelector(".trace-panel");
  const back = panel.querySelector(".back"), forward = panel.querySelector(".forward");
  let cursor = 0, stage = -1, activePixel = -1;
  const show = next => {
    stage = next;
    refresh();
    if (stage < 0) trace.focus();
    else {
      if (stage===0) canvas.scrollIntoView({block:"nearest"});
      panel.scrollIntoView({block:"nearest"});
    }
  };
  trace.onclick = () => show(stage < 0 ? 0 : -1);
  back.onclick = () => show(stage-1);
  forward.onclick = () => show(stage === 2 ? -1 : stage+1);
  let pending = 0;

  function paint() {
    ctx.clearRect(0,0,512,512);
    for (let i=0; i<64; i++) {
      const x = i%8*64, y = Math.floor(i/8)*64;
      const v = pixels[i];
      ctx.beginPath();
      ctx.roundRect(x+2,y+2,60,60,7);
      ctx.fillStyle = `rgb(${30+68*v},${39+196*v},${52+157*v})`;
      ctx.fill();
      if (document.activeElement === canvas && canvas.matches(":focus-visible") && cursor === i) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      if (activePixel === i) {
        ctx.strokeStyle = "#ffbc76";
        ctx.lineWidth = 6;
        ctx.stroke();
      }
      if (values.checked) {
        ctx.font="bold 24px sans-serif";
        ctx.fillStyle = v > .45 ? "#102028" : "#e4e8f2";
        ctx.textAlign="center";
        ctx.fillText(Math.round(v*16),x+32,y+40);
      }
    }
  }

  function refresh() {
    cancelAnimationFrame(pending);
    pending = 0;
    const blank = pixels.every(n => !n);
    const prediction = predict(model, pixels);
    const {h, p, guess} = prediction;
    const top = range(10).sort((i,j) => p[j]-p[i]).slice(0,3);
    root.querySelector(".instrument").classList.toggle("sample-view", replace && stage<0);
    root.querySelector(".source").textContent = source;
    root.querySelector(".network").innerHTML = wiring(blank ? h.map(()=>0) : h, blank ? p.map(()=>0) : p, pixels, width);
    root.querySelector(".prediction").innerHTML = blank ? '<span class="draw-hint">Draw a digit</span>' :
      `<div class="guess">${guess}</div><div class="bars">${top.map(i => `<div><b>${i}</b><span><i style="width:${100*p[i]}%"></i></span>${pct(p[i])}</div>`).join("")}</div>`;
    trace.disabled = blank;
    if (blank) stage = -1;
    trace.setAttribute("aria-expanded",String(stage>=0));
    trace.textContent = stage>=0 ? "Close trace" : "Trace this guess";
    panel.hidden = stage<0;
    activePixel = -1;
    let detail = "";
    if (stage>=0) {
      const {pixel,steps} = explain(model,pixels,prediction,top);
      activePixel = pixel;
      const step = steps[stage];
      detail = step.title+". "+step.body;
      panel.querySelector("[role=status]").innerHTML = `<h3>${stage+1} / 3 · ${step.title}</h3><p>${step.body}</p>`;
      back.disabled = !stage;
      forward.textContent = stage===2 ? "Done" : "Next step →";
      if (step.path) {
        const [x,y,x2,y2] = step.path, mid=(x+x2)/2;
        root.querySelector(".wires").insertAdjacentHTML("beforeend",
          `<path class="signal" d="M${x} ${y}C${mid} ${y},${mid} ${y2},${x2} ${y2}" fill="none" stroke="var(--gold)" stroke-width="3"/>
          <circle cx="${x2}" cy="${y2}" r="7" fill="var(--gold)"/>`);
      }
    }
    paint();
    update(blank ? "Empty drawing." : source + ". Top guesses " + top.map(i=>i+" at "+pct(p[i])).join(", ")+". "+detail, !replace && pixels.filter(v=>v>.25).length >= 4);
  }
  function load() {
    stage = -1;
    const example = samples[sample++ % samples.length];
    pixels = [...example.x];
    source = "Writer’s label · " + example.y;
    replace = true;
    refresh();
  }
  function clear() {
    pixels = Array(64).fill(0);
    source = "Your drawing";
    replace = false;
  }
  function stroke(e) {
    const box = canvas.getBoundingClientRect();
    const x = 8*(e.clientX-box.left)/box.width-.5, y = 8*(e.clientY-box.top)/box.height-.5;
    const [a,b] = last ?? [x,y];
    // Brush coverage along the line segment avoids gaps even on fast strokes.
    const dx = x-a, dy = y-b;
    let changed = false;
    pixels.forEach((v,i) => {
      const rx = i%8-a, ry = Math.floor(i/8)-b;
      const t = Math.min(1,Math.max(0,(rx*dx+ry*dy)/(dx*dx+dy*dy || 1)));
      const coverage = Math.max(0, Math.min(1, 1.25-Math.hypot(rx-dx*t, ry-dy*t)));
      pixels[i] = Math.max(v, Math.round(coverage*16)/16);
      if (pixels[i] !== v) changed = true;
    });
    last = [x,y];
    if ((changed || !panel.hidden) && !pending) pending = requestAnimationFrame(refresh);
  }
  canvas.onpointerdown = e => {
    if (pointer != null) return;
    stage = -1;
    pointer = e.pointerId;
    canvas.setPointerCapture(pointer);
    if (replace) clear();
    last=null;
    stroke(e);
  };
  canvas.onpointermove = e => { if (pointer === e.pointerId) stroke(e); };
  canvas.onlostpointercapture = () => { pointer = null; };
  canvas.onkeydown = e => {
    const delta = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-8, ArrowDown:8}[e.key];
    if (delta) cursor = Math.min(63,Math.max(0,cursor+delta));
    else if (e.key === " ") {
      stage = -1;
      if (replace) clear();
      pixels[cursor] = pixels[cursor] ? 0 : 1;
      refresh();
    } else return;
    e.preventDefault();
    paint();
  };
  canvas.onfocus = canvas.onblur = values.onchange = paint;
  root.querySelector(".sample").onclick = load;
  root.querySelector(".clear").onclick = () => { clear(); refresh(); };
  load();
}
