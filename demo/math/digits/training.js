import { createModel, trainEpoch, evaluate, percent, decode, fields, triage } from "./network.js";
import { drawLab } from "./drawing.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const axes = {width: [0,8,16,32], rate: [.01,.05,.15,.5], epochs: [1,4,8,12]};
const labels = {width:"Hidden units", rate:"Learning rate", epochs:"Epochs"};
const architecture = n => n ? "64 → " + n + " → 10" : "64 → 10";
export const configName = run => architecture(run.width) + " · η " + run.rate + " · " + run.epochs + " epoch" + (run.epochs === 1 ? "" : "s");

export const thresholds = [0,.5,.65,.75,.8,.9,.95];
// Prevent rounding a passing rate to the 2% boundary.
const errorRate = (wrong,accepted) => {
  const rate = 100*wrong/accepted;
  return rate.toFixed(2)==="2.00" && wrong*50!==accepted ? rate.toFixed(3) : rate.toFixed(2);
};
export const describePolicy = ({accepted,wrong,deferred,total}) =>
  (accepted ? wrong+" errors among "+accepted+" automatic decisions ("+errorRate(wrong,accepted)+"%)" : "No automatic decisions")+
  " · "+deferred+" of "+total+" sent for review ("+(100*deferred/total).toFixed(2)+"%)";

export function validRun(run) {
  return run && Array.isArray(run.policies) && run.policies.length === thresholds.length &&
    run.policies.every(p=>p && [p.accepted,p.wrong,p.deferred,p.total].every(Number.isInteger)) && Object.keys(axes).every(k => axes[k].includes(run[k])) &&
    Array.isArray(run.trace) && run.trace.length === run.epochs+1 &&
    run.trace.every(row => [row.train, row.validation].every(r => Number.isFinite(r?.loss) &&
      Number.isInteger(r?.correct) && Number.isInteger(r.total) && r.total > 0));
}

// Rebuild any saved model from its initialization and epoch shuffle seeds.
// No model weights, handwriting, voice or transcripts go into browser storage.
export async function fit(config, data, onEpoch) {
  const model = createModel(config.width);
  const trace = [];
  for (let epoch = 0; epoch <= config.epochs; epoch++) {
    if (epoch) trainEpoch(model, data.train, config.rate, epoch);
    if (onEpoch) {
      trace.push({train:evaluate(model,data.train), validation:evaluate(model,data.validation)});
      if (!onEpoch(trace)) return;
    }
    await sleep(onEpoch ? 95 : 0);
  }
  return {model, trace};
}

function chart(trace, epochs) {
  if (!trace.length) return '<p>Train a model to see how the loss changes.</p>';
  const peak = Math.max(...trace.flatMap(r => [r.train.loss, r.validation.loss]), .1);
  const {train, validation} = trace.at(-1);
  const plot = (key,color) => {
    const x = i => 40 + i/epochs*350, y = row => 151-row[key].loss/peak*130;
    return `<polyline points="${trace.map((r,i)=>x(i)+","+y(r)).join(" ")}" fill="none" stroke="${color}" stroke-width="2.6"/>
      <circle cx="${x(trace.length-1)}" cy="${y(trace.at(-1))}" r="4" fill="${color}"/>`;
  };
  return `<div><em>Train · ${train.loss.toFixed(3)}</em> &nbsp; <i>Validation · ${validation.loss.toFixed(3)}</i></div>
    <svg viewBox="0 0 410 185" role="img" aria-label="Loss at epoch ${trace.length-1} of ${epochs}">
      <path d="M40 21H390M40 86H390M40 151H390" stroke="#39404f"/>
      <text x="2" y="25">${peak.toFixed(1)}</text><text x="16" y="155">0</text>
      <text x="38" y="177">0</text><text x="180" y="177">Epoch</text><text x="382" y="177">${epochs}</text>
      ${plot("train","var(--mint)")}${plot("validation","var(--purple)")}
    </svg>
    <div>Validation accuracy <b>${percent(validation)}</b></div>`;
}

export function training(root, data, state, change) {
  const {runs} = state;
  root.innerHTML = `<div class="simulation training"><form>
    ${Object.entries(axes).map(([key,options]) => `<label>${labels[key]}
      <select name="${key}">${options.map(n=>`<option value="${n}">${key==="width" && !n ? "Linear baseline" : n}</option>`).join("")}</select></label>`).join("")}
    <button class="primary">Train model</button>
    </form><div class="result"></div></div>
    <div class="tip" role="status"></div><div class="runs"></div>`;
  const form = root.querySelector("form");
  const result = root.querySelector(".result");
  const log = root.querySelector(".runs");
  const tip = root.querySelector(".tip");
  const button = form.querySelector("button");

  function select(index) {
    const run = runs[index];
    result.innerHTML = chart(run?.trace ?? [], run?.epochs);
    log.innerHTML = !runs.length ? "" : `<div class="table-scroll"><table><thead><tr><th>Run</th><th>Hidden</th><th>Rate</th><th>Epochs</th><th>Train</th><th>Validation</th></tr></thead><tbody>
      ${runs.map(({trace, width, rate, epochs}, i) => `<tr class="${i===index ? "selected" : ""}">
        <td><button data-run="${i}" title="View run ${i+1}">#${i+1}</button></td>
        <td>${width || "Linear"}</td><td>${rate}</td><td>${epochs}</td>
        <td>${percent(trace.at(-1).train)}</td><td>${percent(trace.at(-1).validation)}</td></tr>`).join("")}
      </tbody></table></div>`;
    tip.textContent = !run ? "Start with the defaults. Each curve tracks average loss. Lower is better." :
      "Showing run #"+(index+1)+". "+(runs.length < 2 ? "A different width is ready. Train again to compare." : "Select a run number to compare its curves. Choose your final model in lesson 7.");
    if (state.locked != null) tip.textContent = "Reviewing run #"+(index+1)+". Run #"+(state.locked+1)+" was chosen for the final test.";
    if (run) {
      for (const name of Object.keys(axes)) form.elements[name].value = run[name];
      change("Run "+(index+1)+": "+configName(run)+", training accuracy "+percent(run.trace.at(-1).train)+", validation "+percent(run.trace.at(-1).validation)+". "+runs.length+" runs saved.");
    }
  }
  let busy = false;
  log.onclick = e => {
    if (e.target.matches("[data-run]") && !busy) select(+e.target.dataset.run);
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (state.locked != null) {
      tip.textContent = "Your final test is complete. Review your saved runs or reset in the field guide to start over.";
      return;
    }
    if (busy) { busy = false; button.disabled = true; return; }
    const config = Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,Number(v)]));
    const existing = runs.findIndex(run => configName(run)===configName(config));
    if (existing >= 0) {
      select(existing);
      tip.textContent = "These settings reproduce run #"+(existing+1)+". Change one setting for a new comparison.";
      return;
    }
    busy = true;
    for (const field of form.querySelectorAll("select")) field.disabled = true;
    button.textContent = "Stop training";
    try {
      const trained = await fit(config, data, trace => {
        if (!busy) return false;
        tip.textContent = "Epoch "+(trace.length-1)+" of "+config.epochs+" · 3,000 training examples";
        result.innerHTML = chart(trace, config.epochs);
        return true;
      });
      if (busy && trained && state.locked == null) {
        const policies = thresholds.map(t=>triage(trained.model,data.validation,t));
        runs.push({...config, trace: trained.trace, policies});
      }
      select(runs.length-1);
      if (runs.length === 1) form.elements.width.value = runs[0].width ? 0 : 16;
      if (!busy) tip.textContent = "Stopped. Your completed runs are still here.";
    } finally {
      busy = false;
      button.disabled = state.locked != null;
      button.textContent = state.locked == null ? "Train model" : "Model frozen";
      for (const field of form.querySelectorAll("select")) field.disabled = state.locked != null;
    }
  };
  select(runs.length-1);
  if (runs.length === 1) form.elements.width.value = runs[0].width ? 0 : 16;
  if (!runs.length) {
    form.elements.rate.value = .15;
    form.elements.epochs.value = 8;
  }
  return function freeze() {
    for (const control of form.querySelectorAll("select,button")) control.disabled = true;
    button.textContent = "Model frozen";
    select(state.locked);
  };
}

function download(model, run, result, example, threshold) {
  const weights = Object.fromEntries(fields.map(k => [k, model[k]]));
  const code = `"""My digit classifier · Math canvas
Network ${configName(run)}. Accuracy on the original UCI test split: ${result.correct}/${result.total}.
Learned from 3,000 development samples. This score need not transfer to other scans.
Data and sample: Alpaydin & Kaynak (1998) https://doi.org/10.24432/C50P49
CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ (8x8 counts, row-major).
Run with Python 3. Pass 64 space-separated counts from 0 to 16, or try the example.
"""
import math
import sys

review_threshold = ${threshold}
weights = ${JSON.stringify(weights)}
sample = ${JSON.stringify(example.x.map(v=>v*16))}  # label ${example.y}


def dense(x, w, b):
    return [bias + sum(val * w[i*len(x)+j] for j, val in enumerate(x))
            for i, bias in enumerate(b)]


def predict(counts):
    if len(counts) != 64 or not all(0 <= v <= 16 for v in counts):
        raise ValueError("Provide an 8x8 grid of 64 values between 0 and 16.")
    x = [v / 16 for v in counts]
    if weights["b"]:
        x = [max(0, a) for a in dense(x, weights["w"], weights["b"])]
    z = dense(x, weights["v"], weights["c"])
    exp = [math.exp(v - max(z)) for v in z]
    return [v / sum(exp) for v in exp]


if __name__ == "__main__":
    probabilities = predict(list(map(float, sys.argv[1:])) if sys.argv[1:] else sample)
    print("Send for review" if max(probabilities) < review_threshold else "Accept automatically")
    for digit in sorted(range(10), key=probabilities.__getitem__, reverse=True)[:3]:
        print(digit, format(probabilities[digit], ".2%"))
`;
  const url = URL.createObjectURL(new Blob([code], {type:"text/plain"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "my_digit_classifier.py";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function project(root, data, state, change, assess, loadTest) {
  const {runs} = state;
  let busy = false;
  function render() {
    if (busy) return;
    if (state.locked != null) return score(state.locked);
    if (runs.length < 2) {
      root.innerHTML = '<h3>Prepare two different runs</h3><p>Compare a baseline with a second design before opening the test set.</p><a class="action" href="#training">Go to training →</a>';
      return;
    }
    root.innerHTML = `<h3>Choose from your validation results</h3><p>Which model makes the strongest case for testing? Consider the score and how many parameters it needs. A larger network may be harder to justify for a tiny gain.</p>
      <form><label>Model to evaluate<select>${runs.map((run,i)=>`<option value="${i}">#${i+1} · ${configName(run)} · ${percent(run.trace.at(-1).validation)}</option>`).join("")}</select></label>
      <p class="count"></p>
      <p>Send uncertain scans to a person. A 75% cutoff means the model acts only when its best guess gets at least 75% probability. Try different cutoffs on the validation data before committing.</p>
      <label>Minimum probability for automatic decisions<select class="threshold">
      ${thresholds.map(t=>`<option value="${t}">${t ? Math.round(t*100)+"%" : "Accept everything"}</option>`).join("")}</select></label>
      <div class="policy" role="status"></div>
      <label><input required type="checkbox"> I’m ready to freeze this choice for the final test.</label>
      <button class="primary">Run final test</button></form>`;
    const select = root.querySelector("select");
    const cutoff = root.querySelector(".threshold");
    cutoff.onchange = select.onchange = () => {
      const run = runs[select.value];
      const policy = run.policies[cutoff.selectedIndex];
      const summary = describePolicy(policy);
      const verdict = policy.meets ? "Meets both validation targets" : "Misses a validation target";
      root.querySelector(".policy").innerHTML = `<b>${verdict}</b><br>${summary}`;
      change(configName(run)+" cutoff "+cutoff.value+". Validation: "+summary+". "+verdict);
      const n = run.width ? 75*run.width+10 : 650;
      root.querySelector(".count").textContent = n.toLocaleString("en-US")+" parameters · "+run.trace.at(-1).validation.loss.toFixed(3)+" validation loss";
    };
    select.onchange();
    root.querySelector("form").onsubmit = e => { e.preventDefault(); state.threshold = +cutoff.value; score(+select.value); };
  }
  async function score(index) {
    busy = true;
    const run = runs[index];
    root.innerHTML = '<p role="status">Rebuilding the selected model and scoring 1,797 new samples…</p>';
    try {
      const [rows,{model}] = await Promise.all([loadTest().then(decode), fit(run,data)]);
      const result = evaluate(model,rows,true);
      const policy = triage(model,rows,state.threshold);
      state.locked = index;
      const validation = percent(run.trace.at(-1).validation);
      const errors = result.mistakes.sort((a,b)=>b.confidence-a.confidence);
      root.innerHTML = `<h3>Run #${index+1} · ${configName(run)}</h3>
        <div class="report"><span><i>${validation}</i>Validation</span><span><em>${percent(result)}</em>Test accuracy</span><span><strong>${result.correct} / ${result.total}</strong>Correct</span></div>
        <p>Validation examples came from the training pool. These test digits came from different writers. Sampling variation and handwriting style can both affect the gap.</p>
        <h3>Frozen policy · ${Math.round(state.threshold*100)}% cutoff</h3>
        <div class="policy">${describePolicy(policy)}</div>
        <p>Compare the error rate on automatic decisions with 2%, and the review rate on all scans with 10%. Reviewed scans are excluded from the automatic error calculation.</p>
        <h3>Inspect confident mistakes</h3><p>Here are the highest scoring incorrect guesses, including any sent for review. Look at the stroke that might have misled it.</p>
        <div class="mistakes">${errors.slice(0,4).map(({x,y,guess,confidence})=>`
          <div><div class="tiny">${x.map(v=>`<span style="opacity:${v}"></span>`).join("")}</div>
          <b>True ${y} → guess ${guess}</b><small>${(confidence*100).toFixed(1)}% · ${confidence < state.threshold ? "Review" : "Accepted"}</small></div>`).join("")}</div>
        <button class="primary export">Download my model (.py)</button>
        <p>Run with Python 3. Includes the learned weights, prediction code and an example. No packages needed.</p>
        <h3>Try your model</h3><div class="own"></div>`;
      root.querySelector(".export").onclick = () => download(model,run,result,data.train[1],state.threshold);
      const report = "Final test run #"+(index+1)+", "+configName(run)+", validation "+validation+", correct "+result.correct+" out of 1797. "+describePolicy(policy);
      drawLab(root.querySelector(".own"),model,errors.length ? errors : rows, text => change(report+" "+text));
      assess(result,policy);
    } catch (e) {
      busy = false;
      root.innerHTML = '<p>The final test did not load. Your training runs are saved.</p><button>Retry test</button>';
      root.querySelector("button").onclick = () => score(index);
      console.error(e);
    }
  }
  render();
  return render;
}
