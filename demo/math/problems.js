// Only these bounded numbers can enter a diagram, whether from a form or a model.
export const examples = { slope: "1,2,5,4", linear: "3x + 4 = 19", triangle: "3,4" };

export function parseProblem(topic, input) {
  if (typeof input !== "string" || input.length > 80) throw Error("Enter a short problem.");
  if (topic === "linear") {
    const match = input.toLowerCase().replaceAll("−", "-").match(
      /^\s*([+-]?)\s*(\d{1,2})?\s*x\s*(?:([+-])\s*(\d{1,2}))?\s*=\s*([+-]?\d{1,3})\s*$/,
    );
    if (!match) throw Error("Use a linear equation like 3x + 4 = 19 with small whole numbers.");
    const a = (match[1] === "-" ? -1 : 1) * Number(match[2] ?? 1);
    if (!a) throw Error("The coefficient of x must be nonzero.");
    return { topic, a, b: (match[3] === "-" ? -1 : 1) * Number(match[4] ?? 0), c: Number(match[5]) };
  }
  const values = input.split(",").map(s => /^\s*\d{1,2}\s*$/.test(s) ? Number(s) : NaN);
  const [x, y, u, v] = values;
  if (topic === "slope") {
    if (values.length !== 4 || !values.every((n, i) => n >= 1 && n <= (i % 2 ? 5 : 6)))
      throw Error("Choose whole numbers from 1 to 6 for x and 1 to 5 for y.");
    if (x === u && y === v) throw Error("The two points need to be different.");
    return { topic, x, y, u, v };
  }
  if (topic === "triangle") {
    if (values.length !== 2 || !values.every(n => n >= 1 && n <= 12))
      throw Error("Choose two whole numbers between 1 and 12.");
    return { topic, a: x, b: y };
  }
  throw Error("Choose slope, linear or triangle.");
}

export function fraction(n, d) {
  if (!d) return "undefined";
  let a = Math.abs(n), b = Math.abs(d);
  while (b) [a, b] = [b, a % b];
  const top = n * Math.sign(d) / a;
  const bottom = Math.abs(d) / a;
  return bottom === 1 ? String(top) : top + "/" + bottom;
}

export const term = n => n === 1 ? "x" : n === -1 ? "-x" : n + "x";
export const offset = n => n === 0 ? "" : (n < 0 ? " - " : " + ") + Math.abs(n);

export function describe(p) {
  const { a, b, c, x, y, u, v } = p;
  switch (p.topic) {
    case "notes": return "Tutor notes · " + p.title;
    case "linear": return term(a) + offset(b) + " = " + c;
    case "slope": return "Slope from (" + x + ", " + y + ") to (" + u + ", " + v + ")";
    case "triangle": return "Right triangle with legs " + a + " and " + b;
  }
}

// Each practice question changes one fact. Don't give away the answer on the worksheet.
export function practice(p) {
  const { a, b, c, x, y, u, v } = p;
  if (p.topic === "slope") {
    const end = u === x ? x + 2 : u;
    const height = v + 1 === y ? v + 2 : v + 1;
    return {
      question: "Keep A at (" + x + ", " + y + "). What’s the slope if B moves to (" + end + ", " + height + ")?",
      hint: "Divide the new rise, " + (height - y) + ", by the run, " + (end - x) + ".",
      answer: fraction(height - y, end - x),
      reversed: fraction(end - x, height - y),
    };
  }
  if (p.topic === "linear") {
    return {
      question: "Solve " + term(a) + offset(b) + " = " + (c + a) + " for x.",
      hint: "After removing the constant, divide " + (c + a - b) + " by " + a + ".",
      answer: fraction(c + a - b, a),
    };
  }
  const k = a % 3 + 1;
  return {
    question: "What’s the hypotenuse of a right triangle with legs " + (3*k) + " and " + (4*k) + "?",
    hint: "Add the two squared lengths, then take the positive square root.",
    answer: String(5*k),
  };
}

export function isCorrect(raw, answer) {
  const cleaned = raw.replaceAll("−", "-").trim();
  const match = /^([+-]?(?:\d{1,8}(?:\.\d{1,8})?|\.\d{1,8}))(?:\s*\/\s*([+-]?\d{1,8}))?$/.exec(cleaned);
  if (!match) return false;
  const [n, d = "1"] = answer.split("/");
  return Number(match[2] ?? 1) !== 0 && Number(match[1]) * Number(d) === Number(n) * Number(match[2] ?? 1);
}
