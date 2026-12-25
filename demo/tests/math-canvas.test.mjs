import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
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
async function browserPage(t, width, onSocket) {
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
    if (file === "math/") file = "math/index.html";
    if (file === "vendor/openai-realtime-agents.umd.js") file = sdk;
    if (file.startsWith("vendor/local-vad/") || file.endsWith("capabilities")) return route.fulfill({status:404});
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep)) return route.abort();
    await route.fulfill({path: full}).catch(() => route.abort());
  });
  if (onSocket) await page.routeWebSocket("ws://127.0.0.1:8765/**", onSocket);
  await page.goto("http://127.0.0.1:7860/math/");
  await page.locator(".handle").waitFor();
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

test("the real browser SDK sends interruptible audio, exchanges board tools and closes the mic", async t => {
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
  });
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
  const run = async (id, args) => {
    const item = {type:"function_call", id, call_id:id, status:"completed", name:"canvas", arguments:JSON.stringify(args)};
    send({type:"response.created",response:{id, status:"in_progress",output:[]}});
    send({type:"response.output_item.done",response_id:id,output_index:0,item});
    send({type:"response.done",response:{id,status:"completed",output:[item]}});
    return waitFor(() => events.find(e => e.item?.type === "function_call_output" && e.item.call_id === id)?.item.output);
  };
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
