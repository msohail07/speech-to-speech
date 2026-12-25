import { softmax } from "./network.js";
import { icon } from "./drawing.js";

const fmt = n => +n.toFixed(3);
const signed = n => n < 0 ? "− " + fmt(-n) : "+ " + fmt(n);

function neuron({top, bottom, bias}) {
  const z = top + bottom*.5 + bias;
  return `<div class="flow">
    <div class="votes">
      <em>1 × ${top} = ${top}</em>
      <strong>0.5 × ${bottom} = ${fmt(bottom*.5)}</strong>
      <i>Bias ${signed(bias)}</i>
    </div>
    <svg viewBox="0 0 100 140" aria-hidden="true">
      <path d="M0 14C50 14 50 70 100 70" stroke="var(--mint)"/>
      <path d="M0 70H100" stroke="var(--gold)"/>
      <path d="M0 126C50 126 50 70 100 70" stroke="var(--purple)"/>
    </svg><div class="sum">Σ</div><span>→</span>
    <div class="score"><b>${fmt(z)}</b>${z > 0 ? "Match" : "No match"}</div>
  </div>`;
}

function gates({left, right, relu}) {
  const combine = (l,r) => relu ? Math.max(0,l-r)+Math.max(0,r-l) : l-r+r-l;
  const a=left-right, b=right-left;
  return `<div class="gate-math">
    <span><em>${a}</em> → <em>${relu ? Math.max(0,a) : a}</em></span>
    <span><i>${b}</i> → <i>${relu ? Math.max(0,b) : b}</i></span>
    <span>Sum = ${combine(left,right)}</span>
    </div><table><thead><tr><th>Left</th><th>Right</th><th>Target</th><th>Sum</th></tr></thead>
    <tbody>${[[0,0],[1,0],[0,1],[1,1]].map(([l,r]) => `
      <tr class="${left===l && right===r ? "selected" : ""}"><td>${l}</td><td>${r}</td><td>${l^r}</td><td>${combine(l,r)} ${(l^r)===combine(l,r) ? "✓" : "×"}</td></tr>`).join("")}</tbody></table>`;
}

function probabilities({three, eight}) {
  const [p,q] = softmax([three,eight]);
  return `<div class="shares">
    <b>3 <em>${(p*100).toFixed(1)}%</em></b><b><i>${(q*100).toFixed(1)}%</i> 8</b>
    <div><span style="width:${100*p}%"></span></div></div>
    <div class="loss">Loss for the true label 3 <b>${(-Math.log(p)).toFixed(3)}</b></div>
    <p>${three === eight ? "Both scores are equal." : three > eight ? "The top guess matches the label." : "8 wins, but the true label is 3."}</p>`;
}

function gradient({weight, rate}) {
  const p = softmax([.8*weight,0])[0];
  const g = (p-1)*.8;
  const next = weight-rate*g;
  const points = Array.from({length:81},(_,i) => {
    const w = -4 + .1*i;
    return (20+i*4.5) + "," + (142-38*Math.log1p(Math.exp(-.8*w)));
  });
  const dot = w => `cx="${200+w*45}" cy="${142-38*Math.log1p(Math.exp(-.8*w))}"`;
  return `<div class="gradient">
    <svg viewBox="0 0 400 173" role="img" aria-label="Loss decreases as this weight increases">
      <path d="M20 10V142H380" stroke="#697688" fill="none"/>
      <polyline points="${points.join(" ")}" stroke="var(--purple)" stroke-width="3" fill="none"/>
      <text x="42" y="20">Loss</text><text x="307" y="165">Weight</text>
      <text x="12" y="164">−4</text><text x="196" y="164">0</text><text x="374" y="164">4</text>
      <circle ${dot(weight)} r="7" fill="var(--gold)"/>
      <circle ${dot(next)} r="4" fill="var(--mint)"/>
    </svg>
    <div>p = ${fmt(p)} · gradient = ${fmt(g)}<br>
    <strong>${weight}</strong> − ${rate} × (${fmt(g)}) ≈ <em>${fmt(next)}</em></div>
    <p>Loss · ${fmt(-Math.log(p))} → ${fmt(-Math.log(softmax([next*.8,0])[0]))}</p></div>`;
}

const configs = {
  neuron: {
    fields: { top:["Top weight",2,-3,3,.5], bottom:["Bottom weight",-1,-3,3,.5], bias:["Bias",-.5,-3,3,.5] },
    draw:neuron, tip:"The inputs stay fixed at 1 and 0.5. A positive score means a match.",
  },
  layers: {
    fields: {left:["Left pixel",1], right:["Right pixel",0], relu:["Use ReLU",1]},
    draw:gates, tip:"The arrows show each score before and after the gate. Turn off ReLU to see which rows fail.",
  },
  loss: {
    fields: {three:["Score for 3",1,-4,4,.5], eight:["Score for 8",2,-4,4,.5]},
    draw:probabilities, tip:"Both scores compete for a single share of 100%. A smaller loss means more went to the true digit.",
  },
  gradient: {
    fields: {weight:["Current weight",0,-4,3,.1], rate:["Learning rate",.5,.1,2,.1]},
    draw:gradient, tip:"Input 0.8, target 1, competing score 0. Gold marks the current weight. Mint marks the proposed update.",
  },
};

export function experiment(root, id, update) {
  const {fields,draw,tip} = configs[id];
  root.innerHTML = `<div class="simulation"><form>
    ${Object.entries(fields).map(([key,[label,value,min,max,step]]) => min === undefined ?
      `<label><input type="checkbox" name="${key}" ${value ? "checked" : ""}>${label}</label>` :
      `<label>${label}<output></output><input aria-label="${label}" name="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>`).join("")}
      <button type="reset">${icon("replay")}Reset</button>
    </form><div class="result"></div></div><div class="tip">${tip}</div>`;
  const form = root.querySelector("form");
  const output = root.querySelector(".result");
  let sawFailure = false;
  function render() {
    const state = {};
    for (const input of form.querySelectorAll("input")) {
      state[input.name] = input.type === "checkbox" ? Number(input.checked) : input.valueAsNumber;
      const label = input.parentElement.querySelector("output");
      if (label) label.value = input.value;
    }
    output.innerHTML = draw(state);
    if (state.relu===0) sawFailure = true;
    const achieved = {
      neuron: state.top + .5*state.bottom + state.bias === 0,
      layers: sawFailure && state.relu===1,
      loss: state.three-state.eight >= Math.log(9),
      gradient: state.weight===0 && state.rate===1,
    };
    update(JSON.stringify(state)+" "+output.innerText.replace(/\s+/g, " "), achieved[id]);
  }
  form.oninput = render;
  form.onreset = () => requestAnimationFrame(render);
  render();
}
