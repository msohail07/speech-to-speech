import { setupTutor } from "../tutor.js";
import { isCorrect } from "../problems.js";
import { drawLab, icon } from "./drawing.js";
import { lessons, exam } from "./lessons.js";
import { experiment } from "./experiments.js";
import { split, percent } from "./network.js";
import { training, project, fit, validRun, thresholds, configName, describePolicy } from "./training.js";

const $ = selector => document.querySelector(selector);
const key = "math-canvas.digits.v1";
const pad = n => String(n).padStart(2,"0");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const articles = [];
const labs = [];
const review = new Map();
history.scrollRestoration = "manual";
const state = {current:0, passed:[], labs:[], runs:[], locked:null, threshold:0, notes:""};
try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (saved && Array.isArray(saved.runs) && saved.runs.every(validRun) && Array.isArray(saved.passed)) {
    state.runs = saved.runs;
    if (typeof saved.notes === "string") state.notes = saved.notes.slice(0,500);
    if (Array.isArray(saved.labs)) state.labs = saved.labs.filter(Number.isInteger);
    if (thresholds.includes(saved.threshold)) state.threshold = saved.threshold;
    state.passed = saved.passed.filter(n => Number.isInteger(n) && n >= 0 && n < 14);
    if (Number.isInteger(saved.locked) && state.runs[saved.locked]) state.locked = saved.locked;
    if (Number.isInteger(saved.current) && lessons[saved.current]) state.current = saved.current;
  }
} catch { /* Storage can be disabled in private browsing. */ }

function save() {
  try { localStorage.setItem(key, JSON.stringify(state)); }
  catch { $("#saved").textContent = "Storage unavailable · progress is temporary"; }
}

const load = async file => {
  const response = await fetch(new URL(file + ".bin", import.meta.url));
  if (!response.ok) throw Error("Couldn’t load "+file);
  return new Uint8Array(await response.arrayBuffer());
};

const goals = [
  "Draw a digit on the grid. Light up at least four cells and compare the top guesses.",
  "Make the score exactly zero. You can change any of the three controls.",
  "Switch off ReLU and inspect the two failing rows. Then turn it back on.",
  "Give the correct digit at least 90% probability by changing the scores.",
  "Keep the weight at zero. Adjust the learning rate to make the next weight 0.4.",
];

const complete = i => state.passed.includes(i*2) && state.passed.includes(i*2+1)
  && (i >= 5 || state.labs.includes(i)) && (i !== 5 || state.runs.length >= 2) && (i !== 6 || (state.locked != null && review.has(13)));

function progress() {
  const count = lessons.filter((_,i)=>complete(i)).length;
  $("#meter div").style.width = 100*count/lessons.length + "%";
  $("#progress").textContent = count + " of 7 lessons complete";
  lessons.forEach((lesson,i) => {
    const link = $("nav a[href='#"+lesson.id+"']");
    link.classList.toggle("done",complete(i));
    if (state.current===i) link.setAttribute("aria-current","step");
    else link.removeAttribute("aria-current");
    link.querySelector("span").innerHTML = complete(i) ? icon("tick") : pad(i+1);
    link.setAttribute("aria-label", lesson.name + (complete(i) ? ", complete" : ""));
    const reminder = articles[i].querySelector(".reminder");
    if (reminder) reminder.hidden = complete(i) || !state.passed.includes(i*2) || !state.passed.includes(i*2+1);
  });
  const next = lessons.findIndex((_,i)=>!complete(i));
  const record = $("#record");
  if (record) record.hidden = !complete(6);
  $("#finish").innerHTML = next < 0 ?
    '<h2>Course complete</h2><p>You trained and compared models, evaluated unseen handwriting and made a deployment decision. Take your classifier with you using the download above.</p><button class="review">Review the 14 questions</button>' :
    '<p>Finish each lab and its two checks, then compare two runs and evaluate your model.</p><a class="action" href="#'+lessons[next].id+'">Return to '+lessons[next].name+' →</a>';
  save();
}

function articleMarkup(lesson, i) {
  const next = lessons[i+1];
  return `<article id="${lesson.id}">
    <div class="eyebrow">${i===6 ? "Final project" : "Lesson "+pad(i+1)} <span></span> <small>${lesson.minutes} min</small></div>
    <h1>${lesson.title}</h1>
    <p class="lead">${lesson.intro}</p>
    <div class="lab"></div>
    ${i<5 ? '<div class="goal" role="status"></div>' : ""}
    ${lesson.steps.map(([title, body],j)=>`
      <section class="concept"><span>${j+1}</span><h2>${title}</h2><div>${body}</div></section>`).join("")}
    <div class="questions"></div>
    ${next ? `<div class="reminder" hidden>Both checks passed. <a href="#${lesson.id}">${i===5 ? "Compare two different runs" : "Finish the lab task"}</a> to complete this lesson.</div>
      <a class="action next" href="#${next.id}">Next · ${next.name} ${icon("forward")}</a>` : '<div id="finish"></div>'}
  </article>`;
}


// The final recommendation comes from the learner's checked answer. Give them
// a compact, printable record of both the model selection and the blind test.
function projectReport(state, result, policy) {
  const run = state.runs[state.locked];
  const {validation,train} = run.trace.at(-1);
  const decision = policy.meets
    ? "Both targets held on the test set. Validate on live scans before relying on this classifier."
    : "Hold deployment. Revise the design and evaluate on fresh writers.";
  const report = document.createElement("section");
  report.id = "record";
  report.innerHTML = `<div class="print-only">
    <div class="eyebrow">Math canvas · Neural networks</div>
    <h1>Handwritten digit recognition</h1>
    <p>Run #${state.locked+1} · ${configName(run)} · ${Math.round(state.threshold*100)}% cutoff</p>
    <h2>What I tested</h2>
    <p>A classifier for centered handwritten digits, using 64 normalized ink counts. Each batch had up to 32 examples. I compared ${state.runs.length} training runs on validation data.</p>
    <table><thead><tr><th>Split</th><th>Correct</th><th>Accuracy</th><th>Mean loss</th></tr></thead>
    <tbody>${[train,validation,result].map((r,i)=>`<tr><td>${["Training","Validation","Test"][i]}</td><td>${r.correct} / ${r.total}</td><td>${percent(r)}</td><td>${r.loss.toFixed(3)}</td></tr>`).join("")}</tbody></table>
    <h2>Can the scanning team use it?</h2>
    <p>Fewer than 2% of automatic decisions may be wrong. The team can review up to 10% of all scans.</p>
    <h3>Validation</h3><p>${describePolicy(run.policies[thresholds.indexOf(state.threshold)])}</p>
    <h3>Test · 13 new writers</h3><p>${describePolicy(policy)}</p>
    <h2>Recommendation</h2><p>${decision}</p>
  </div>
  <div class="screen-only">
    <h2>Make your case</h2>
    <label for="reason">Which result mattered most? Describe a mistake you saw and one change you’d test next.</label>
    <textarea id="reason" rows="4" maxlength="500" placeholder="Optional notes for your report"></textarea>
    <button class="primary">Print or save report</button>
  </div>
  <div class="print-only"><p class="notes"></p><p class="attribution">Alpaydin & Kaynak (1998). Optical Recognition of Handwritten Digits, UCI Machine Learning Repository. https://doi.org/10.24432/C50P49 · CC BY 4.0 · Repacked and split for training.</p></div>`;
  const input = report.querySelector("textarea");
  input.value = state.notes;
  const notes = report.querySelector(".notes");
  notes.textContent = state.notes;
  input.oninput = () => {
    state.notes = notes.textContent = input.value;
    save();
  };
  report.querySelector("button").onclick = () => window.print();
  $("#project .questions").after(report);
}

function mountQuiz(index, questions) {
  const host = articles[index].querySelector(".questions");
  host.innerHTML = "<h2>Check your understanding</h2>";
  questions.forEach((q, j) => {
    const n = index*2+j;
    const form = document.createElement("form");
    const label = "prompt-"+n;
    form.className = "question";
    form.setAttribute("aria-labelledby",label);
    form.innerHTML = `<h3 id="${label}">${q.prompt}</h3>
      ${q.options ? q.options.map((option,i)=>`<label><input type="radio" required name="answer" value="${i}">${option}</label>`).join("") :
        `<input aria-labelledby="${label}" required name="answer" maxlength="30" placeholder="Number or fraction" autocomplete="off">`}
      <div class="actions"><button class="primary">Check answer</button><button type="button" class="hint">Hint</button></div>
      <div role="status"></div>`;
    host.append(form);
    const feedback = form.querySelector("[role=status]");
    const inputs = [...form.querySelectorAll("input")];
    function grade(answer) {
      const ok = q.options ? answer === String(q.answer) : isCorrect(answer,String(q.answer));
      if (!ok) {
        const messages = q.options ? q.feedback : q.errors;
        feedback.textContent = Object.hasOwn(messages,answer) ? messages[answer] : "Try again. "+q.hint;
      } else {
        if (!state.passed.includes(n)) state.passed.push(n);
        form.classList.add("correct");
        form.querySelector(".actions").hidden = true;
        inputs.forEach(input => { input.disabled = true; });
        if (q.options) inputs[q.answer].checked = true;
        else inputs[0].value = answer;
        feedback.textContent = "✓ Correct. "+q.why;
        progress();
      }
      tutor.sync();
      return feedback.textContent;
    }
    const hint = () => {
      feedback.textContent = q.hint;
      tutor.sync();
      return q.hint;
    };
    form.onsubmit = e => {
      e.preventDefault();
      grade(new FormData(form).get("answer"));
    };
    form.oninput = () => { feedback.textContent = ""; };
    form.querySelector(".hint").onclick = hint;
    review.set(n,{form, grade, q, hint});
    if (state.passed.includes(n)) grade(String(q.answer));
  });
}

function closeMenu() {
  document.body.classList.remove("open");
  $("#menu").setAttribute("aria-expanded","false");
  $("#scrim").hidden = true;
}

function go(element, instant = false) {
  if (!element) return;
  closeMenu();
  element.scrollIntoView({block:"start",behavior:instant || motion.matches ? "instant" : "smooth"});
}

function currentQuestion() {
  const index = state.current*2;
  return [index,index+1].find(n=>review.has(n) && !state.passed.includes(n));
}

function context() {
  const {title, intro} = lessons[state.current];
  const article = articles[state.current];
  const next = review.get(currentQuestion());
  const focus = [...article.querySelectorAll(".concept, .question")].find(el => {
    const box = el.getBoundingClientRect();
    return box.top < innerHeight*.5 && box.bottom > 90;
  });
  const question = next ? next.q.prompt + " " + (next.q.options ?? []).map((o,i)=>(i+1)+". "+o).join(" ") +
    " Feedback: "+next.form.querySelector("[role=status]").textContent : "No pending quiz here.";
  return `Lesson ${state.current+1}: ${title}. ${intro} Lab: ${labs[state.current] ?? "Preparing"}. Reading: ${focus?.innerText.slice(0,450) ?? "Lab"}. Next check: ${question}`;
}

function courseTool(call) {
  try {
    if (call.name !== "course") throw Error("Unknown tool.");
    const {action, value} = JSON.parse(call.arguments);
    const next = review.get(currentQuestion());
    if (action === "lesson") {
      if (!/^[1-7]$/.test(String(value))) throw Error("Choose a lesson from 1 to 7.");
      state.current = Number(value)-1;
      go(articles[state.current], true);
      progress();
    } else if (action === "hint" || action === "check") {
      if (!next) throw Error("There is no pending question here.");
      go(next.form,true);
      if (action === "hint") next.hint();
      else {
        const answer = String(value).trim();
        if (next.q.options && !/^[123]$/.test(answer)) throw Error("Use an option number from 1 to 3.");
        const feedback = next.grade(next.q.options ? String(Number(answer)-1) : answer);
        return {output: feedback};
      }
    } else if (action === "experiment") {
      const form = articles[state.current].querySelector(".simulation:not(.training) form");
      const [name,number] = String(value).split("=");
      const input = form?.querySelectorAll("input");
      const target = input && [...input].find(el=>el.name===name);
      if (!target || !number?.trim() || !Number.isFinite(+number)) throw Error("Use a control from the current experiment.");
      if (target.type === "checkbox") target.checked = !!Number(number);
      else target.value = number;
      target.dispatchEvent(new Event("input",{bubbles:true}));
      go(form.closest(".lab"),true);
    } else throw Error("Unknown action.");
    tutor.sync();
    return {output:context()};
  } catch (error) { return {output:error.message}; }
}

const tutor = setupTutor({
  tool: {type:"function", name:"course", description:"Use only at the learner’s request. Show a lesson, adjust a lab, hint or check their explicit answer.",
    parameters:{type:"object",properties:{
      action:{type:"string",enum:["lesson","experiment","hint","check"],description:"lesson, experiment, hint, or check"},
      value:{type:"string",description:"Lesson 1–7, control=value from current lab e.g. bias=1, or student answer (number, fraction or option number 1–3)."},
    },required:["action"]}},
  executeTool:courseTool,
  instructions:()=> "Tutor a beginner in neural networks. Speak briefly. Ask for a prediction, then wait. Use current lab numbers. Offer a hint before explaining. Never invent a measurement or claim a check passed. Only check an answer the learner actually gave. Let the learner choose and test their own model.\n"+context(),
  pause:()=>window.scrollTo({top:scrollY,behavior:"instant"}),
  welcome:"Try “Why did it guess that?” or “Take me to lesson three.” Interrupt anytime.",
});

function showGuide() {
  closeMenu();
  $("#dialog-content").innerHTML = `<h2 id="dialogtitle">Field guide</h2>
    <p>Seven lessons · about 70 minutes · basic algebra</p>
    <p>Work down the page, finish the lab tasks and answer both questions in each lesson. You can revisit any step. Compare two training runs, then choose one for the final test.</p>
    <h3>Follow one drawing</h3>
    <dl>
      <dt>Input</dt><dd>64 pixel counts, each divided by 16.</dd>
      <dt>Weighted sum</dt><dd>Multiply inputs by learned weights, add them up, then add the bias.</dd>
      <dt>Activation</dt><dd>ReLU keeps positive scores and clips negative scores to zero.</dd>
      <dt>Softmax</dt><dd>Divide each exponentiated score by the sum of all ten exponentials.</dd>
      <dt>Loss</dt><dd>−ln of the probability assigned to the true digit. Smaller is better.</dd>
      <dt>Backpropagation</dt><dd>Compute gradients from the output back through each layer. Update parameters by subtracting the learning rate times the average gradient.</dd>
      <dt>Accuracy</dt><dd>Correct predictions divided by examples. Use validation for comparison and the final test for an independent estimate.</dd>
    </dl>
    <h3>Data and privacy</h3>
    <p>Alpaydin & Kaynak (1998), <a href="https://doi.org/10.24432/C50P49" target="_blank" rel="noopener">Optical Recognition of Handwritten Digits</a>, UCI Machine Learning Repository, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Repacked as bytes, scaled to 0–1 and split for training. The opening reference network uses 16 hidden units and 8 passes at rate 0.15.</p>
    <p>Training stays in your browser. This course saves progress, run settings and report notes on this device. It does not save your drawings or voice. Voice requires the local server and can make mistakes.</p>
    <button id="reset">Reset course progress</button>`;
  $("#reset").onclick = () => {
    if (!confirm("Clear all checks, training runs and final results on this device?")) return;
    try { localStorage.removeItem(key); } catch { /* Nothing persisted. */ }
    if (location.hash) history.replaceState(null,"",location.href.split("#")[0]);
    location.reload();
  };
  $("dialog").showModal();
}

async function start() {
  const data = split(await load("development"));
  $("nav").innerHTML = lessons.map(({id,name},i) =>
    (i===0 ? "<h3>Foundations</h3>" : i===3 ? "<h3>Learning</h3>" : i===6 ? "<h3>Assessment</h3>" : "")+
    `<a href="#${id}"><span></span>${name}</a>`).join("");
  $("main").innerHTML = lessons.map(articleMarkup).join("");
  articles.push(...document.querySelectorAll("article"));
  const lab = i => articles[i].querySelector(".lab");
  const update = i => (text, success) => {
    if (i<5) {
      if (success && !state.labs.includes(i)) {
        state.labs.push(i);
        progress();
      }
      const goal = articles[i].querySelector(".goal");
      const finished = state.labs.includes(i);
      goal.classList.toggle("met",finished);
      const note = finished ? "✓ Lab complete" : "Your task";
      const label = note+" · "+goals[i];
      if (goal.textContent !== label) goal.textContent = label;
      text += " "+label;
    }
    labs[i] = text;
    if (state.current===i) tutor.sync();
  };
  lessons.slice(0,6).forEach((lesson,i) => mountQuiz(i,lesson.questions));
  for (let i=1; i<=4; i++) experiment(lab(i),lessons[i].id,update(i));
  let showProject;
  const freezeTraining = training(lab(5),data,state,text => {
    update(5)(text);
    progress();
    if (state.locked == null) showProject?.();
  });
  showProject = project(lab(6),data,state,update(6),(result,policy)=>{
    freezeTraining();
    projectReport(state,result,policy);
    lessons[6].questions = exam(result,policy);
    mountQuiz(6,lessons[6].questions);
    progress();
  },()=>load("test"));

  document.addEventListener("click", e => {
    const link = e.target.closest('a[href^="#"]');
    if (link) {
      e.preventDefault();
      go($(link.hash));
    }
    if (e.target.closest(".review")) {
      const dialog = $("dialog");
      $("#dialog-content").innerHTML = '<h2 id="dialogtitle">Your course review</h2>' +
        [...review.values()].map(({q})=>`<h3>${q.prompt}</h3><p>${q.why}</p>`).join("");
      dialog.showModal();
    }
  });
  $("#menu").onclick = () => {
    if (document.body.classList.contains("open")) return closeMenu();
    document.body.classList.add("open");
    $("#menu").setAttribute("aria-expanded","true");
    $("#scrim").hidden = false;
  };
  $("#scrim").onclick = closeMenu;
  $("#guide").onclick = showGuide;
  document.addEventListener("keydown",e=>{ if (e.key==="Escape") closeMenu(); });

  const initial = lessons.findIndex(lesson=>location.hash==="#"+lesson.id);
  if (initial>=0) state.current=initial;
  progress();
  const {model} = await fit({width:16,rate:.15,epochs:8},data);
  const samples = [data.train[401], ...data.train.slice(0,401), ...data.train.slice(402)];
  drawLab(lab(0),model,samples,update(0));
  go(articles[state.current],true);
  const track = () => {
    const index = articles.findLastIndex(article=>article.getBoundingClientRect().top<=Math.min(200,innerHeight*.4));
    if (index>=0 && state.current!==index) {
      state.current = index;
      progress();
    }
    tutor.sync();
  };
  window.addEventListener("scroll",track,{passive:true});
  track();
  $("#talk").disabled = false;
}

$("#talk").disabled = true;
start().catch(error => {
  console.error(error);
  $("main").innerHTML = '<h2>Course data unavailable</h2><p>Open the course through the local demo server, then reload this page.</p>';
});
