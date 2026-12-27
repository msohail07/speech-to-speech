import { describe, examples, isCorrect, parseProblem, practice } from "./problems.js";
import { boardContext, lesson } from "./lessons.js";
import { graphPoint, icon } from "./diagrams.js";
import { setupTutor } from "./tutor.js";

const $ = selector => document.querySelector(selector);
const main = $("main");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let active, timer, scrollTimer;
let speed = 1;
let playing = false;
const rows = () => Array.from(active.parentElement.children);
const context = () => boardContext(active.parentElement, rows().indexOf(active));
const tutor = setupTutor({ context, move, append, pause, write, check });

function animate(row) {
  row.classList.remove("drawing");
  if (reduce.matches) return;
  void row.offsetWidth;
  row.classList.add("drawing");
}

// Steps remain readable without playback. Reveal the work once, as it comes into view.
const observer = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    animate(target);
  }
}, { rootMargin: "0px 0px -16% 0px" });

function select(row) {
  active?.removeAttribute("aria-current");
  active = row;
  active.setAttribute("aria-current", "step");
  const list = rows();
  const index = list.indexOf(active);
  $("#progress").textContent = active.parentElement.problem.topic === "notes" ? "Note " + (index+1) : index === 0 ? "Problem" :
    index === list.length-1 ? "Practice" : `Step ${index} of ${list.length-2}`;
  $("#prev").disabled = index === 0 && !active.parentElement.previousElementSibling;
  $("#next").disabled = index === list.length-1 && !active.parentElement.nextElementSibling;
  tutor.sync();
}

function go(row) {
  if (!row) throw Error("There are no more steps in this direction.");
  select(row);
  observer.unobserve(row);
  row.scrollIntoView({ behavior: reduce.matches ? "instant" : "smooth", block: "start" });
  animate(row);
}

function move(direction) {
  pause();
  if (direction === "next") go(active.nextElementSibling ?? active.parentElement.nextElementSibling?.firstElementChild);
  else if (direction === "previous") go(active.previousElementSibling ?? active.parentElement.previousElementSibling?.lastElementChild);
  else if (direction === "replay") go(active);
  else {
    const target = rows()[Number(direction)];
    if (!target) throw Error("That step is not on the canvas.");
    go(target);
  }
}

function pause() {
  clearTimeout(timer);
  playing = false;
  const start = $("#start");
  if (start.title === "Play walkthrough") return;
  start.innerHTML = icon("play");
  start.ariaLabel = start.title = "Play walkthrough";
}

function advance() {
  clearTimeout(timer);
  if (!active.nextElementSibling) return pause();
  timer = setTimeout(() => {
    go(active.nextElementSibling);
    advance();
  }, 5300 / speed);
}

$("#start").onclick = () => {
  if (playing) return pause();
  playing = true;
  $("#start").innerHTML = icon("pause");
  $("#start").ariaLabel = $("#start").title = "Pause walkthrough";
  go(active.nextElementSibling ? active : rows()[0]);
  advance();
};
$("#speed").onclick = () => {
  speed = speed === 1 ? 1.5 : speed === 1.5 ? 0.75 : 1;
  $("#speed").textContent = speed + "×";
  document.documentElement.style.setProperty("--pace", 1/speed);
  if (playing) advance();
};
$("#prev").onclick = () => move("previous");
$("#next").onclick = () => move("next");
$("#replay-step").onclick = () => move("replay");

window.addEventListener("wheel", pause, { passive: true });
window.addEventListener("touchmove", pause, { passive: true });
window.addEventListener("keydown", event => {
  if (event.target.closest("nav")) return;
  if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) pause();
});
window.addEventListener("scroll", () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    // Follow the reader after scrolling settles, never redirect their scroll.
    if (playing) return;
    const bottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const row = bottom ? main.lastElementChild.lastElementChild :
      document.elementFromPoint(innerWidth / 2, Math.min(180, innerHeight * .32))?.closest("section");
    if (row && row !== active) select(row);
  }, 140);
});

function append(problem) {
  pause();
  const article = document.createElement("article");
  article.problem = problem;
  main.append(article);
  article.innerHTML = lesson(problem, main.children.length - 1);
  for (const section of article.children) observer.observe(section);
  if (problem.topic === "slope") bindGraph(article);
  go(article.firstElementChild);
}

// Free-form work is plain text in its own notebook entry. Never interpret model output as markup.
function write(value, note = "") {
  if (typeof value !== "string" || !value.trim() || value.length > 120 ||
      typeof note !== "string" || note.length > 240) throw Error("Write one short expression and explanation.");
  pause();
  let article = main.lastElementChild;
  if (article !== active.parentElement || article.problem.topic !== "notes") {
    article = document.createElement("article");
    article.problem = { topic: "notes", title: value.slice(0, 40) };
    main.append(article);
  }
  const row = document.createElement("section");
  row.className = "step note";
  row.innerHTML = '<span class="marker"></span><div><h2>Tutor notes</h2><p></p><div class="math"></div></div>';
  row.querySelector(".marker").textContent = article.children.length + 1;
  row.querySelector("p").textContent = note;
  row.querySelector(".math").textContent = value;
  article.append(row);
  go(row);
}

function check(value) {
  const form = active.parentElement.querySelector(".check");
  if (!form || typeof value !== "string" || !value.trim() || value.length > 32)
    throw Error("Give a practice answer as a number or fraction.");
  form.querySelector("input").value = value;
  go(form.closest("section"));
  feedback(form, false);
}

function bindGraph(article) {
  const plot = article.querySelector(".plot");
  const handle = plot.querySelector(".handle");
  let pointer;
  function update({ u, v }) {
    const p = article.problem;
    if ((p.x === u && p.y === v) || (u === p.u && v === p.v)) return;
    const next = { ...p, u, v };
    const template = document.createElement("template");
    template.innerHTML = lesson(next, Array.from(main.children).indexOf(article));
    const replacement = template.content;
    // Preserve pointer capture and keyboard focus while the figure changes.
    const newHandle = replacement.querySelector(".handle");
    handle.style.cssText = newHandle.style.cssText;
    handle.ariaLabel = newHandle.ariaLabel;
    for (const selector of [".plot .diagram", ".intro p", ".step .diagram", ".step p", ".step .math"]) {
      const changed = replacement.querySelectorAll(selector);
      article.querySelectorAll(selector).forEach((el, i) => el.replaceWith(changed[i]));
    }
    article.querySelectorAll(".drawing").forEach(el => el.classList.remove("drawing"));
    article.querySelector(".another").hidden = true;
    article.querySelector(".check").reset();
    article.problem = next;
    select(article.firstElementChild);
  }
  handle.onpointerdown = event => {
    pause();
    pointer = event.pointerId;
    handle.setPointerCapture(pointer);
  };
  handle.onpointermove = event => {
    if (pointer === event.pointerId) update(graphPoint(plot.querySelector("svg"), event.clientX, event.clientY));
  };
  handle.onlostpointercapture = () => { pointer = undefined; };
  handle.onkeydown = event => {
    const arrows = { ArrowUp: [0,1], ArrowDown: [0,-1], ArrowLeft: [-1,0], ArrowRight: [1,0] };
    const delta = arrows[event.key];
    if (!delta) return;
    event.preventDefault();
    const {u,v,x,y} = article.problem;
    const n = u + delta[0] === x && v + delta[1] === y ? 2 : 1;
    const next = { u: u + delta[0]*n, v: v + delta[1]*n };
    if (next.u >= 1 && next.u <= 6 && next.v >= 1 && next.v <= 5) update(next);
  };
}

function feedback(form, hintOnly) {
  pause();
  const section = form.closest("section");
  const {answer, hint, reversed} = practice(section.parentElement.problem);
  const output = section.querySelector(".feedback");
  const value = form.querySelector("input").value;
  const correct = !hintOnly && isCorrect(value, answer);
  const swapped = !hintOnly && reversed && isCorrect(value, reversed);
  output.textContent = correct ? "Correct! The answer is " + answer + "." :
    swapped ? "That’s run over rise. Flip the fraction so the vertical change is on top." :
    hintOnly ? hint : "Try again. " + hint;
  output.classList.toggle("y", correct);
  section.querySelector(".another").hidden = !correct;
  select(section);
}

main.oninput = event => {
  const section = event.target.closest(".practice");
  if (!section) return;
  section.querySelector(".feedback").textContent = "";
  section.querySelector(".another").hidden = true;
  select(section);
};
main.onsubmit = event => {
  event.preventDefault();
  feedback(event.target, false);
};
main.onclick = event => {
  const button = event.target.closest("button");
  if (button?.matches(".marker")) {
    pause();
    go(button.closest("section"));
  }
  if (button?.matches(".hint")) feedback(button.form, true);
  if (button?.matches(".another")) {
    const p = button.closest("article").problem;
    if (p.topic === "linear") {
      const b = p.b === 0 ? 5 : -p.b;
      append({ ...p, b, c: p.a * (p.c % 7 + 2) + b });
    }
    if (p.topic === "triangle") {
      append({ ...p, a: p.b % 12 + 1, b: p.a });
    }
    if (p.topic === "slope") append({ topic: "slope", x: 1, y: 2, u: 2 + p.u % 5, v: 1 + p.v % 5 });
  }
};

const builder = $("#builder");
const topic = $("#topic");
function fields() {
  $("#error").textContent = "";
  const labels = { slope: ["A · x", "A · y", "B · x", "B · y"], linear: ["Equation"], triangle: ["Leg a", "Leg b"] };
  const defaults = examples[topic.value].split(",");
  $("#fields").innerHTML = labels[topic.value].map((label, i) =>
    `<label>${label}<input autocomplete="off" required name="value" value="${defaults[i]}" ${topic.value === "linear" ? "" : 'inputmode="numeric"'}></label>`).join("");
}
topic.onchange = fields;
$("#new").onclick = () => {
  pause();
  fields();
  builder.showModal();
  $("#fields input").select();
};
$("#problem").onsubmit = event => {
  event.preventDefault();
  let problem;
  try {
    problem = parseProblem(topic.value, new FormData(event.target).getAll("value").join(","));
  } catch (e) {
    $("#error").textContent = e.message;
    return;
  }
  builder.close();
  append(problem);
};
$("#outline").onclick = () => {
  pause();
  $("#entries").replaceChildren(...Array.from(main.children, (article, i) => {
    const button = document.createElement("button");
    button.textContent = (i+1) + ".  " + describe(article.problem);
    button.onclick = () => {
      $("#notebook").close();
      go(article.firstElementChild);
    };
    return button;
  }));
  $("#notebook").showModal();
};

append(parseProblem("slope", examples.slope));
