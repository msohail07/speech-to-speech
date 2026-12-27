// A compact, dependency-free classifier. Matrices are row-major, one row per
// receiving unit. A zero-width hidden layer is the linear softmax baseline.
function random(seed) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
}

function shuffle(rows, seed) {
  const next = random(seed);
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i+1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

export function decode(bytes) {
  if (bytes.length % 65) throw Error("Incomplete digit data");
  return Array.from({length: bytes.length / 65}, (_, i) => ({
    x: Array.from(bytes.subarray(i*65, i*65 + 64), n => n/16),
    y: bytes[i*65 + 64],
  }));
}

export function split(bytes) {
  const rows = shuffle(decode(bytes), 174);
  return { train: rows.slice(0, 3000), validation: rows.slice(3000) };
}

export function createModel(width) {
  const next = random(732);
  function matrix(n, m) {
    const scale = Math.sqrt(6 / (m + n));
    return Array.from({length: n*m}, () => (2*next() - 1)*scale);
  }
  return {
    width, w: matrix(width, 64), b: Array(width).fill(0),
    v: matrix(10, width || 64), c: Array(10).fill(0),
  };
}

function dense(x, w, b) {
  const out = b.slice();
  for (let i = 0; i < b.length; i++) {
    for (let j = 0; j < x.length; j++) out[i] += x[j]*w[i*x.length+j];
  }
  return out;
}

export function softmax(z) {
  const peak = Math.max(...z);
  const exp = z.map(v => Math.exp(v-peak));
  const sum = exp.reduce((a,b) => a+b);
  return exp.map(v => v/sum);
}

export function predict(model, x) {
  const {width, w, b, v, c} = model;
  const h = width ? dense(x, w, b).map(n => Math.max(n,0)) : x;
  const scores = dense(h, v, c);
  const p = softmax(scores);
  return {h, scores, p, guess: p.indexOf(Math.max(...p))};
}

export function evaluate(model, rows, inspect = false) {
  let correct = 0, loss = 0;
  const mistakes = [];
  for (const {x, y} of rows) {
    const {guess, scores, p} = predict(model, x);
    const peak = Math.max(...scores);
    loss += peak - scores[y] + Math.log(scores.reduce((s,v) => s + Math.exp(v-peak), 0));
    if (guess === y) correct++;
    else if (inspect) mistakes.push({x, y, guess, confidence: p[guess]});
  }
  return {correct, total: rows.length, loss: loss/rows.length, mistakes};
}

// Accumulate gradients without changing the weights until the entire batch
// has contributed. For softmax + cross-entropy the score gradient is p - target.
export function accumulate(model, grad, {x, y}) {
  const {h, p} = predict(model, x);
  const dh = Array(model.width).fill(0);
  for (let i = 0; i < 10; i++) {
    const delta = p[i] - Number(y === i);
    grad.c[i] += delta;
    for (let j = 0; j < h.length; j++) {
      const k = i*h.length + j;
      grad.v[k] += delta*h[j];
      if (model.width && h[j] > 0) dh[j] += delta*model.v[k];
    }
  }
  for (let i = 0; i < model.width; i++) {
    grad.b[i] += dh[i];
    for (let j = 0; j < x.length; j++) grad.w[i*x.length+j] += dh[i]*x[j];
  }
}

export const fields = ["w","b","v","c"];

export function trainEpoch(model, rows, rate, epoch) {
  const batch = 32;
  const order = shuffle(rows.slice(), 487 + epoch);
  const grad = createModel(model.width);
  for (let start = 0; start < rows.length; start += batch) {
    const end = Math.min(rows.length, start + batch);
    for (const key of fields) grad[key].fill(0);
    for (let i = start; i < end; i++) accumulate(model, grad, order[i]);
    for (const key of fields) {
      for (let k = 0; k < model[key].length; k++) {
        model[key][k] -= rate * grad[key][k] / (end-start);
      }
    }
  }
}

export const percent = result => (100*result.correct/result.total).toFixed(1) + "%";

// Triage is fitted on validation only. Keep confident mistakes in the numerator
// and exclude deferred samples from both parts of the accepted error rate.
export function triage(model, rows, threshold) {
  let accepted = 0, wrong = 0;
  for (const {x,y} of rows) {
    const {guess,p} = predict(model,x);
    if (p[guess] < threshold) continue;
    accepted++;
    if (guess !== y) wrong++;
  }
  const deferred = rows.length - accepted;
  return {
    accepted, wrong, deferred, total:rows.length,
    meets: accepted > 0 && wrong*50 < accepted && deferred*10 <= rows.length,
  };
}
