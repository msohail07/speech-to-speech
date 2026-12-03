// Each lesson has a bounded, deterministic answer and board sequence. The voice
// model receives this context, but its free-form speech is not verified yet.
export const lessons = [
  { id:'addition', icon:'↗', category:'Linear algebra', title:'Vector addition', subtitle:'Two vectors, one new direction.', problem:'(3, 2) + (1, 2)', question:'What happens when we add these vectors?', hint:'What do you notice about the components?', answer:[4,4], placeholder:'e.g. (4, 4)',
    steps:[{label:'Start with the first vector', math:'a = (3, 2)', diagram:'a'},{label:'Add each matching component', math:'(3 + 1, 2 + 2)', diagram:'components'},{label:'The resulting vector', math:'a + b = (4, 4)', diagram:'result'}], vectors:[{label:'a',x:3,y:2,color:'purple'},{label:'b',x:1,y:2,color:'orange'}] },
  { id:'scaling', icon:'⤢', category:'Linear algebra', title:'Scaling a vector', subtitle:'Same direction, a different size.', problem:'2 · (2, 1)', question:'What changes when we double a vector?', hint:'Try multiplying each component by 2.', answer:[4,2], placeholder:'e.g. (4, 2)',
    steps:[{label:'Start with the vector', math:'v = (2, 1)',diagram:'a'},{label:'Multiply each component by 2', math:'(2 × 2, 2 × 1)',diagram:'components'},{label:'The scaled vector', math:'2v = (4, 2)',diagram:'result'}], vectors:[{label:'v',x:2,y:1,color:'purple'},{label:'2v',x:4,y:2,color:'orange'}] },
  { id:'dot', icon:'⊙', category:'Linear algebra', title:'The dot product', subtitle:'Multiply, add, and get one number.', problem:'(2, 1) · (1, 2)', question:'What single number do these vectors give?', hint:'Multiply the matching components, then add.', answer:4, placeholder:'e.g. 4',
    steps:[{label:'Pair matching components', math:'(2 × 1) + (1 × 2)',diagram:'components'},{label:'Multiply each pair', math:'2 + 2',diagram:'components'},{label:'Add the products', math:'a · b = 4',diagram:'result'}], vectors:[{label:'a',x:2,y:1,color:'purple'},{label:'b',x:1,y:2,color:'orange'}] },
  { id:'equation', icon:'𝑥', category:'Algebra', title:'Linear equations', subtitle:'Keep both sides in balance.', problem:'2x + 3 = 11', question:'What would you do first to get x alone?', hint:'Which number is being added to the x term?', answer:4, placeholder:'e.g. 4',
    steps:[{label:'Subtract 3 from both sides', math:'2x + 3 − 3 = 11 − 3',diagram:'a'},{label:'Simplify both sides', math:'2x = 8',diagram:'components'},{label:'Divide both sides by 2', math:'x = 4',diagram:'result'}], vectors:[] }
];
export function parseAnswer(input, answer) {
  const text=String(input).trim().replace(/^x\s*=\s*/i,'');
  if (Array.isArray(answer)) {
    const wrapped=/^\(.*\)$/.test(text)||/^\[.*\]$/.test(text);
    const value=wrapped?text.slice(1,-1).trim():text;
    const match=value.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:[,;]|\s+)\s*([+-]?\d+(?:\.\d+)?)$/);
    return !!match && Number(match[1])===answer[0] && Number(match[2])===answer[1];
  }
  return /^[+-]?\d+(?:\.\d+)?$/.test(text) && Number(text)===answer;
}
export function lessonInstructions(lesson, revealed) {
  const visible=lesson.steps.slice(0,revealed).map(s=>s.math).join('; ') || 'no steps yet';
  return `You are Pip, a friendly, patient local math tutor for algebra and linear algebra. The selected lesson is ${lesson.title}. The board problem is ${lesson.problem}. Correct answer: ${Array.isArray(lesson.answer)?`(${lesson.answer.join(', ')})`:lesson.answer}. When this context was set, board steps visible were: ${visible}. Later tool results may reveal additional steps. Give one brief helpful hint or question at a time. Encourage the student to try; do not volunteer the answer immediately. If the student explicitly asks to see the next step or if showing a step helps, call the write_step tool before explaining that step. Only describe steps the tool returns. When asked an unrelated or more advanced question, be honest that this is an early prototype. Never claim the board updated unless the tool confirms it. Do not mention a camera or request visual input.`;
}
