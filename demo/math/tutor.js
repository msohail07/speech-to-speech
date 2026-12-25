import { S2sRealtimeClient } from "../s2s-realtime-client.js";
import { parseProblem } from "./problems.js";
import { icon } from "./diagrams.js";

const tool = {
  type: "function",
  name: "canvas",
  description: "Move to a step or write a requested new math problem. Call once, then teach from the result.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["next", "previous", "replay", "step", "linear", "slope", "triangle", "write", "check"], description: "next, previous, replay, step, linear, slope, triangle, write or check" },
      value: { type: "string", description: "For step: number (0 = overview). For linear: 3x+4=19. For slope: x1,y1,x2,y2 (x 1–6, y 1–5). For triangle: two leg lengths e.g. 3,4 (1–12). Integers for diagrams. For write: one plain math expression, no LaTeX. For check: student practice answer as a number or fraction." },
      note: { type: "string", description: "For write only: a short explanation of the expression." },
    },
    required: ["action"],
  },
};

export function applyTool(call, board) {
  try {
    if (call.name !== tool.name) throw Error("Unknown tool.");
    const { action, value, note } = JSON.parse(call.arguments);
    if (["previous","next","replay"].includes(action)) board.move(action);
    else if (action === "step" && /^\d$/.test(String(value))) board.move(String(value));
    else if (action === "write") board.write(value, note);
    else if (action === "check") board.check(value);
    else board.append(parseProblem(action, value));
    return { output: board.context() };
  } catch (error) {
    return { output: "Canvas unchanged. " + error.message + " Ask for clarification." };
  }
}

function instructions(board) {
  if (board.instructions) return board.instructions();
  return `You are a patient one-to-one spoken math tutor. Give one short explanation or hint, then pause for the learner. Ask one specific question at a time. Use everyday words, no markdown or LaTeX. Read fractions aloud. Don't give away practice answers unless asked. Use the canvas tool to show requested steps or supported new problems. Use write for one step at a time on other topics when a visual would help. Use check only for an answer the student gave to the practice question. For simple questions just speak. Never claim a drawing changed unless confirmed. The current board supersedes older work.\n${board.context()}`;
}

const states = {
  connecting: "Connecting…", connected: "Listening", "user-speaking": "Hearing you",
  processing: "Thinking…", "ai-speaking": "Speaking",
};

export function setupTutor(board) {
  const $ = selector => document.querySelector(selector);
  const talk = $("#talk"), end = $("#end"), mute = $("#mute"), status = $("#status");
  const captions = $("#captions"), caption = $("#caption");
  let call, syncTimer;
  const unavailable = "Start the local speech server with ./scripts/math-tutor.sh, wait for the models to load, then try again.";

  function show(text) {
    caption.textContent = text;
    captions.hidden = false;
  }

  function render() {
    talk.hidden = !!call;
    status.hidden = end.hidden = !call;
    mute.hidden = !call?.ready;
    mute.innerHTML = icon(call?.muted ? "muted" : "mic");
    mute.ariaLabel = mute.title = call?.muted ? "Unmute" : "Mute";
    const state = call?.client.status;
    status.textContent = call?.muted ? "Muted" : states[state] ?? states.connecting;
    status.dataset.state = state;
  }

  function sync() {
    clearTimeout(syncTimer);
    if (!call?.ready) return;
    // Coalesce drag events and avoid rebuilding the agent for identical positions.
    syncTimer = setTimeout(() => {
      if (!call?.ready) return;
      const prompt = instructions(board);
      if (prompt !== call.client.options.instructions) call.client.updateSession({ instructions: prompt });
    }, 160);
  }

  function hangUp(message) {
    const old = call;
    call = null;
    clearTimeout(syncTimer);
    captions.hidden = true;
    if (message) show(message);
    render();
    if (!old) return;
    clearTimeout(old.timeout);
    old.stream?.getTracks().forEach(track => track.stop());
    void old.client.close().finally(() => {
      if (old.audio.state !== "closed") void old.audio.close().catch(() => {});
    });
  }

  async function start() {
    if (call) return;
    board.pause();
    if (!["localhost", "127.0.0.1"].includes(location.hostname))
      return show("Open the tutor on localhost to use your Mac’s microphone and speech server.");
    if (!globalThis.OpenAIAgentsRealtime) return show("Install the voice client with npm ci --prefix demo and run the local demo server.");
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) return show("Open localhost in a browser with microphone support.");
    const audio = new AudioContext({ latencyHint: "interactive" });
    void audio.resume().catch(() => {});
    const client = new S2sRealtimeClient({
      transport: "websocket", directUrl: "ws://127.0.0.1:8765/v1/realtime",
      audioContext: audio, voice: "bm_fable", language: "en", reasoningEffort: "none",
      startupGreeting: "Start with one short question about the current board. Let me try it before giving hints.",
      localVad: true, instructions: instructions(board), tools: [board.tool ?? tool],
      executeTool: async input => call === session ? (board.executeTool ? board.executeTool(input) : applyTool(input, board)) : { output: "Session ended." },
      acquireMic: async () => {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        });
        if (call !== session) {
          stream.getTracks().forEach(track => track.stop());
          throw Error("Session ended.");
        }
        session.stream = stream;
        stream.getAudioTracks()[0].onended = () => {
          if (call === session) hangUp("Microphone disconnected. Connect a microphone and try again.");
        };
        session.timeout = setTimeout(() => { if (call === session) hangUp(unavailable); }, 15000);
        return stream;
      },
    });
    const session = { client, audio, ready: false, muted: false };
    call = session;
    render();
    show("Allow microphone access to start your local session.");
    const on = (type, callback) => client.addEventListener(type, ({detail}) => {
      if (call === session) callback(detail);
    });
    on("status", render);
    on("error", () => hangUp(unavailable));
    on("server-error", ({error}) => show(error.message));
    on("user-turn-started", () => {
      board.pause();
      caption.textContent = "Listening…";
    });
    on("transcript", ({role, text}) => {
      caption.textContent = (role === "user" ? "You · " : "Tutor · ") + text;
      caption.scrollTop = caption.scrollHeight;
    });
    try {
      await client.connect();
      if (call !== session) return;
      clearTimeout(session.timeout);
      session.ready = true;
      render();
      sync();
      show(board.welcome ?? "You can interrupt anytime. Try “Show me step two.”");
    } catch (e) {
      if (call !== session) return;
      hangUp(e.name === "NotAllowedError" ? "Allow microphone access for localhost and try again." :
        !session.stream ? "Check your microphone connection and permissions, then try again." : unavailable);
    }
  }

  talk.onclick = start;
  end.onclick = () => hangUp();
  mute.onclick = () => {
    call.muted = !call.muted;
    call.client.setMuted(call.muted);
    call.stream.getAudioTracks()[0].enabled = !call.muted;
    render();
  };
  status.onclick = () => { captions.hidden = !captions.hidden; };
  $("#dismiss").onclick = () => { captions.hidden = true; };
  window.addEventListener("pagehide", () => hangUp());
  return { sync };
}
