import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { accumulate, createModel, evaluate, fields, softmax, split, triage } from "../math/digits/network.js";
import { chromium } from "@playwright/test";
import { fraction, isCorrect, parseProblem, practice } from "../math/problems.js";
import { waitFor } from "./helpers.mjs";

test("validates the same bounded math for voice and form submissions", () => {
  assert.deepEqual(parseProblem("linear", "−x + 2 = -7"), {topic: "linear", a: -1, b: 2, c: -7});
  assert.equal(fraction(6, -4), "-3/2");
  assert.equal(fraction(0, -4), "0");
  assert.equal(fraction(1, 0), "undefined");
  assert.equal(isCorrect("-6/4", "-3/2"), true);
  assert.equal(isCorrect("−1.5", "-3/2"), true);
  for (const bad of ["", "0/0", "1/0", "0x0", "0 / 4 / 5"]) assert.equal(isCorrect(bad, "0"), false);
  for (const bad of ["0x=1", "2x + = 3", "x²=4", "3x=4<img>", "5x = 1.5"]) {
    assert.throws(() => parseProblem("linear", bad));
  }
  assert.throws(() => parseProblem("slope", "2,3,2,3"));
  assert.throws(() => parseProblem("triangle", "0,4"));
  assert.equal(practice(parseProblem("linear", "3x + 4 = 19")).answer, "6");
});

const root = path.resolve(import.meta.dirname, "..");
const sdk = "node_modules/@openai/agents-realtime/dist/bundle/openai-realtime-agents.umd.js";
async function browserPage(t, width, onSocket, course = false) {
  const browser = await chromium.launch({args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width, height: 800}, reducedMotion: "reduce"});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") return route.abort();
    let file = url.pathname.slice(1);

    if (file === "vendor/openai-realtime-agents.umd.js") file = sdk;
    if (file.startsWith("vendor/local-vad/") || file.endsWith("capabilities")) return route.fulfill({status:404});
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep)) return route.abort();
    await route.fulfill({path: full}).catch(() => route.abort());
  });
  if (onSocket) await page.routeWebSocket("ws://127.0.0.1:8765/**", onSocket);
  await page.goto("http://127.0.0.1:7860/math/" + (course ? "index.html" : "notebook.html"));
  await page.locator(course ? "#talk:enabled" : ".handle").waitFor();
  return page;
}

test("slope redraw, vertical line, practice and notebook navigation on a phone", async t => {
  const p = await browserPage(t, 360);
  const handle = p.locator(".handle");
  for (let i = 0; i < 4; i++) await handle.press("ArrowLeft");
  assert.match(await p.locator(".step").nth(2).innerText(), /undefined/);
  await handle.press("ArrowRight");
  assert.doesNotMatch(await p.locator(".step").nth(2).innerText(), /undefined/);
  await p.click("#next");
  assert.equal(await p.innerText("#progress"), "Step 1 of 3");
  await p.click("#new");
  await p.fill("#fields input", "x^2=9");
  await p.click("#problem button");
  assert.match(await p.innerText("#error"), /linear equation/);
  await p.fill("#fields input", "3x + 4 = 19");
  await p.click("#problem button");
  assert.equal(await p.locator("article").count(), 2);
  const last = p.locator("article").last();
  await last.locator(".check input").fill("4");
  await last.locator(".check button").first().click();
  assert.match(await last.locator(".feedback").innerText(), /Try again/);
  await last.locator(".check input").fill("12/2");
  await last.locator(".check button").first().click();
  assert.match(await last.locator(".feedback").innerText(), /Correct/);
  await p.click("#outline");
  await p.locator("#entries button").first().click();
  assert.equal(await p.evaluate(() => scrollY), 0);
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 360);
  assert.equal(await p.evaluate(() => document.getAnimations().length), 0);
});

async function voicePage(t, course = false) {
  const events = [];
  let send;
  const p = await browserPage(t, 1280, socket => {
    send = event => socket.send(JSON.stringify({event_id:"test", ...event}));
    socket.onMessage(message => {
      const event = JSON.parse(message);
      events.push(event);
      if (event.type === "session.update") {
        send({type:"session.updated", session: {id:"demo", object:"realtime.session", model:"s2s-local", ...event.session}});
      }
    });
  }, course);
  const run = async (id, args) => {
    const item = {type:"function_call", id, call_id:id, status:"completed", name:course ? "course" : "canvas", arguments:JSON.stringify(args)};
    send({type:"response.created",response:{id, status:"in_progress",output:[]}});
    send({type:"response.output_item.done",response_id:id,output_index:0,item});
    send({type:"response.done",response:{id,status:"completed",output:[item]}});
    return waitFor(() => events.find(e => e.item?.type === "function_call_output" && e.item.call_id === id)?.item.output);
  };
  return { p, events, run, send: event => send(event) };
}

test("the real browser SDK sends interruptible audio, exchanges board tools and closes the mic", async t => {
  const { p, events, run, send } = await voicePage(t);
  await p.evaluate(() => {
    const getMic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await getMic(constraints);
      window.mic = stream.getAudioTracks()[0];
      return stream;
    };
  });
  await p.click("#talk");
  await p.locator("#mute").waitFor();
  const initial = await waitFor(() => events.find(event => event.session?.instructions)?.session);
  assert.match(initial.instructions, /Slope from \(1, 2\) to \(5, 4\)/);
  assert.equal(initial.audio.input.turn_detection.interrupt_response, true);
  assert.equal(initial.tools[0].name, "canvas");
  await waitFor(() => events.some(e => e.type === "input_audio_buffer.append"));
  assert.match(await run("first", {action:"step",value:"2"}), /Focus: step 2/);
  assert.match(await run("second", {action:"linear",value:"3x + 4 = 19"}), /3x \+ 4 = 19/);
  await waitFor(() => events.some(e => e.session?.instructions?.includes("3x + 4 = 19")));
  assert.match(await run("third", {action:"check",value:"6"}), /Correct/);
  assert.match(await run("fourth", {action:"triangle",value:"0,5"}), /unchanged/);
  await run("fifth", {action:"write",value:"<img src=x>", note:"test"});
  assert.equal(await p.locator(".note img").count(), 0);
  assert.equal(await p.innerText(".note .math"), "<img src=x>");
  send({type:"input_audio_buffer.speech_started",item_id:"user",audio_start_ms:0});
  await p.waitForFunction(() => document.querySelector("#status").textContent === "Hearing you");
  await p.click("#mute");
  assert.equal(await p.evaluate(() => window.mic.enabled), false);
  await p.click("#end");
  assert.equal(await p.evaluate(() => window.mic.readyState), "ended");
});

test("an animated walkthrough yields to manual review and preserves earlier work", async t => {
  const p = await browserPage(t, 1280);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.click("#start");
  assert.equal(await p.getAttribute("#start", "aria-label"), "Pause walkthrough");
  assert.ok(await p.locator(".plot .trace").first().evaluate(el => el.getAnimations().length));
  await p.mouse.wheel(0, 450);
  await p.waitForFunction(() => document.querySelector("#start").title === "Play walkthrough");
  await p.click("#new");
  await p.selectOption("#topic", "triangle");
  await p.click("#problem button");
  assert.equal(await p.locator("article").count(), 2);
  assert.match(await p.locator("article").last().innerText(), /√25 = 5/);
  assert.equal(await p.locator(".tiles .trace").count(), 3);
  await p.click("#outline");
  await p.locator("#entries button").first().click();
  await p.waitForFunction(() => scrollY === 0);
  await p.locator(".handle").press("ArrowDown");
  assert.match(await p.locator(".intro p").first().textContent(), /B \(5, 3\)/);
});

test("backpropagation agrees with numerical loss gradients, and triage uses both limits", async () => {
  const data = split(await readFile(path.join(root, "math/digits/development.bin")));
  assert.deepEqual([data.train.length, data.validation.length], [3000,823]);
  assert.deepEqual(softmax([1000,1000]), [.5,.5]);
  const model = createModel(8);
  const grad = createModel(8);
  for (const key of fields) grad[key].fill(0);
  const row = data.train[0];
  accumulate(model, grad, row);
  for (const key of fields) {
    const a = grad[key].map(Math.abs);
    const i = a.indexOf(Math.max(...a));
    assert.ok(a[i] > 0);
    const v = model[key][i], step = .00001;
    model[key][i] = v+step;
    const high = evaluate(model,[row]).loss;
    model[key][i] = v-step;
    const low = evaluate(model,[row]).loss;
    model[key][i] = v;
    assert.ok(Math.abs((high-low)/(2*step)-grad[key][i]) < 1e-6, key);
  }
  const baseline = createModel(0);
  baseline.v.fill(0);
  baseline.v[0] = 10;
  const accepted = {x:[1], y:0}, deferred = {x:[0], y:0};
  const rows = [...Array(90).fill(accepted), ...Array(10).fill(deferred)];
  assert.equal(triage(baseline,rows,.9).meets, true);
  assert.equal(triage(baseline,rows.slice(1),.9).meets, false);
  assert.equal(triage(baseline,[...Array(49).fill(accepted), {x:[1],y:1}],.9).meets,false);
  assert.equal(triage(baseline,rows,1).meets,false);
});

test("a spoken lesson change, experiment and check use the live course state", async t => {
  const { p, events, run } = await voicePage(t, true);
  await p.click("#talk");
  await p.locator("#mute").waitFor();
  const session = await waitFor(() => events.find(e => e.session?.instructions)?.session);
  assert.equal(session.tools[0].name, "course");
  assert.match(session.instructions, /7 at 91.8%/);
  assert.match(await run("first", {action:"lesson",value:"2"}), /Build a single neuron/);
  assert.match(await run("second", {action:"experiment",value:"bias=-1.5"}), /Lab complete/);
  assert.equal(await p.inputValue("#neuron [name=bias]"),"-1.5");
  assert.match(await run("third", {action:"hint"}), /Calculate 4/);
  assert.match(await run("fourth", {action:"check",value:"-1"}), /Add the bias/);
  assert.match(await run("fifth", {action:"check",value:"-1\/2"}), /Correct/);
  assert.match(await run("sixth", {action:"check",value:"2"}), /Correct/);
  assert.match(await p.innerText("#progress"), /1 of 7/);
  await p.click("#end");
});

test("complete the course, freeze a model before testing, resume and review on a phone", async t => {
  const p = await browserPage(t, 1280, null, true);
  let testRequests = 0;
  p.on("request", req => { if (req.url().endsWith("test.bin")) testRequests++; });
  const answer = async (id, value, option) => {
    const checks = p.locator("#"+id+" .question");
    const first = checks.first(), second = checks.last();
    await first.locator("input").fill(value);
    await first.locator(".primary").click();
    assert.match(await first.innerText(), /Correct/);
    await second.locator("input").nth(option).check();
    await second.locator(".primary").click();
    assert.match(await second.innerText(), /Correct/);
  };
  const adjust = (key,value) => p.locator("[name="+key+"][type=range]").evaluate((el,v)=>{
    el.value = v;
    el.dispatchEvent(new Event("input",{bubbles:true}));
  },value);
  await p.click("#pixels .trace");
  await p.click("#pixels .forward");
  assert.match(await p.innerText("#pixels .trace-panel"),/ReLU sends 3.705/);
  await p.click("#pixels .forward");
  assert.match(await p.innerText("#pixels .trace-panel"),/It favors 9/);
  await p.click("#pixels .forward");
  const q = p.locator("#pixels .question").first();
  await q.locator("input").fill("12");
  await q.locator(".primary").click();
  assert.match(await q.innerText(), /raw count/);
  await q.locator(".hint").click();
  assert.match(await q.innerText(), /maximum count/);
  await answer("pixels","3/4",1);
  await p.click("#pixels .reminder a");
  const grid = p.locator("#pixels canvas");
  for (let i=0;i<4;i++) {
    await grid.press("Space");
    await grid.press("ArrowRight");
  }
  await adjust("bias",-1.5);
  await answer("neuron","−0.5",1);
  await p.click("#layers [name=relu]");
  await p.click("#layers [name=relu]");
  await answer("layers","0",2);
  await adjust("eight",-2);
  await answer("loss","1/10",0);
  await adjust("rate",1);
  await answer("gradient","1.3",1);
  await p.click("nav a[href='#training']");
  await p.waitForSelector("nav [aria-current][href='#training']");
  await p.reload();
  await p.waitForSelector("#talk:enabled");
  assert.match(await p.innerText("#progress"), /5 of 7/);
  assert.equal(await p.getAttribute("nav [aria-current]","href"), "#training");
  for (let i=1;i<=2;i++) {
    await p.click(".training button");
    await p.waitForFunction(n=>document.querySelectorAll("[data-run]").length===n,i);
  }
  await answer("training","282",2);
  assert.equal(testRequests,0);
  await p.selectOption("#project select:not(.threshold)","1");
  await p.selectOption(".threshold","0.75");
  assert.match(await p.innerText("#project .policy"),/Meets both validation targets/);
  await p.check("#project .lab form input");
  await p.click("#project .lab form button");
  await p.waitForSelector(".export");
  assert.equal(testRequests,1);
  assert.match(await p.innerText("#project .policy"),/33 errors among 1578/);
  assert.equal(await p.locator("#record").isVisible(),false);
  await answer("project","105",1);
  await p.fill("#reason","<img> Check the review budget");
  await p.emulateMedia({media:"print"});
  assert.match(await p.innerText("#record"), /Hold deployment/);
  assert.equal(await p.locator("#record img").count(),0);
  assert.equal(await p.isVisible("header"),false);
  await p.emulateMedia({media:"screen"});
  await p.setViewportSize({width:360,height:780});
  await p.reload();
  await p.waitForSelector(".review");
  assert.match(await p.inputValue("#reason"), /Check the review budget/);
  assert.equal(await p.locator(".correct").count(),14);
  assert.equal(await p.locator("#project .threshold").count(),0);
  assert.equal(await p.evaluate(()=>document.body.scrollWidth),360);
  await p.click(".review");
  assert.equal(await p.locator("dialog h3").count(),14);
  await p.keyboard.press("Escape");
  await p.click("#menu");
  assert.match(await p.innerText("#progress"), /7 of 7/);
  await p.click("nav a[href='#pixels']");
  assert.equal(await p.locator("#rail").isVisible(),false);
});

test("a passing project needs both limits and locks the training controls", async t => {
  const p = await browserPage(t,1280,null,true);
  await p.click("nav a[href='#training']");
  await p.click(".training button");
  await p.click(".training button");
  await p.waitForFunction(()=>document.querySelector(".training button").textContent === "Train model");
  assert.equal(await p.locator("[data-run]").count(),0);
  await p.click(".training button");
  await p.waitForSelector("[data-run='0']");
  for (const [key,value] of [["width","32"],["rate","0.5"],["epochs","12"]]) {
    await p.selectOption(".training [name="+key+"]",value);
  }
  await p.click(".training button");
  await p.waitForSelector("[data-run='1']");
  await p.selectOption("#project select:not(.threshold)","1");
  await p.selectOption(".threshold","0.8");
  await p.check("#project .lab form input");
  await p.click("#project .lab form button");
  await p.waitForSelector(".export");
  assert.match(await p.innerText("#project .policy"), /27 errors among 1657/);
  assert.equal(await p.isDisabled(".training button"),true);
  const decision = p.locator("#project .question").last();
  await decision.locator("input").nth(1).check();
  await decision.locator(".primary").click();
  assert.match(await decision.innerText(),/review queue fits the budget/);
  await decision.locator("input").first().check();
  await decision.locator(".primary").click();
  assert.match(await decision.innerText(),/Correct/);
});
