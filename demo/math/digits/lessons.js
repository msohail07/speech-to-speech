// Each lesson pairs a manipulable experiment with a worked example and
// transfer questions. Feedback for distractors is specific to the misconception.
const number = (prompt, answer, hint, why, errors = {}) => ({ prompt, answer, hint, why, errors });
const choice = (prompt, options, answer, hint, feedback) =>
  ({prompt, options, answer, hint, feedback, why: feedback[answer]});

export const lessons = [
  {
    id: "pixels", name: "Pixels & inputs", title: "From pixels to predictions", minutes: 7,
    intro: "Draw a digit and watch a neural network read your handwriting. By the end of this course, you’ll train your own and test it on 13 new writers.",
    steps: [
      ["Turn ink into numbers", `A computer gets a grid of numbers. The writers in our dataset drew on paper. Each scan was reduced to <b>8 × 8 cells</b>. A cell records how many of its 16 tiny squares contain ink. Its value runs from 0 to 16.
      <div class="formula"><em>8</em> inked squares ÷ 16 = <em>0.5</em> input</div>
      Dividing by 16 puts every cell on the same 0–1 scale. This is <b>normalization</b>. Switch on pixel values above and compare the edge of a stroke with its center.`],
      ["Separate the input from the answer", `Read the grid left to right, top to bottom. The resulting list of 64 values is the <em>input</em>. The digit the writer intended is the <strong>label</strong>. We keep it separate so the model has to learn from ink.
      <p>Try drawing the same digit off-center. Moving a stroke changes which inputs light up. The reference model learned from centered scans, so a small shift can change its guess. Even a confident guess can be wrong.</p>`],
    ],
    questions: [
      number("A different cell contains 12 inked squares out of 16. What normalized value enters the network?", .75, "Divide the count by the maximum count. A fraction is fine.", "12 ÷ 16 = 0.75. An empty cell would be 0.", {12:"That’s the raw count. Scale it to a number between 0 and 1."}),
      choice("You have 64 pixels and the correct digit. Which values should be available to the model when predicting?", ["The pixels and the correct digit", "Only the pixels", "Only the correct digit"], 1, "Think about what you have when a new drawing arrives.", ["That would leak the answer. The correct digit is only available when teaching or checking.", "Exactly. The label lets us measure a mistake after the prediction.", "There’s no label yet for a new drawing."]),
    ],
  },
  {
    id:"neuron", name:"Weights & bias", title:"Build a single neuron", minutes:9,
    intro:"A neuron gives each input a vote. Change the strength and direction of two votes to see how a score is made.",
    steps:[
      ["Multiply, then add", `Imagine a detector for a top stroke. Input x₁ measures ink at the top and x₂ measures ink at the bottom. A <b>weight</b> says how much one input contributes. A negative weight makes that input count against the pattern.
      <div class="formula">z = <em>w₁x₁</em> + <strong>w₂x₂</strong> + <i>b</i></div>
      With inputs 1 and 0.5, weights 2 and −1, and bias −0.5, the score is 2 − 0.5 − 0.5 = 1. The same rule works with 64 products.`],
      ["Move the threshold", `The <i>bias</i> is a starting score that applies even when every input is zero. In this example we'll count a score above zero as a match.
      <p>Set the first weight to 1 and the second to 0. Lower the bias until the match disappears. A bias of −1 exactly cancels the first vote. This raw score can take values outside the probability range of 0 to 1.</p>`],
    ],
    questions:[
      number("Inputs are 0.5 and 1. Weights are 4 and −3. The bias is 0.5. What is z?", -.5, "Calculate 4 × 0.5 and −3 × 1, then add the bias.", "2 − 3 + 0.5 = −0.5. The negative vote outweighed the other terms.", {"-1":"You found the weighted sum. Add the bias once."}),
      choice("A pixel is always zero in a drawing. What happens to the score for this drawing if you double its weight?",["It doubles","It stays the same","It increases by the bias"],1,"Look at the product of this pixel and its weight.",["Only one weight changed, and it multiplies zero.","Zero times either weight is zero. That input casts no vote.","The bias stays fixed and the pixel still contributes zero."]),
    ],
  },
  {
    id:"layers", name:"Hidden layers", title:"Why stack neurons?", minutes:10,
    intro:"Can a network spot exactly one lit pixel? Flip the two switches and compare a straight sum with a hidden layer.",
    steps:[
      ["Keep the positive part", `A hidden neuron passes its score through a function called <b>ReLU</b>. It keeps positive scores and turns all other scores into zero. Here, the first hidden unit looks for more ink on the left. The second detects the reverse.
      <div class="formula"><em>h₁ = max(0, L − R)</em><br><i>h₂ = max(0, R − L)</i></div>
      Try left on and right off. The scores are 1 and −1. With ReLU the activations are 1 and 0. The output adds them to get 1. Turn ReLU off and the scores cancel.`],
      ["Combine simple patterns", `The pattern “exactly one” is called <b>XOR</b>. No single weighted sum with a threshold can pass both single lights and reject both other cases. To reject zero lights, the bias must be zero or negative. If either single light still wins, both weights must be positive, so two lights will win too.
      <p>Without ReLU, stacking weighted sums just gives another weighted sum. In the digit model each hidden unit can instead learn a different combination of strokes. The ten output neurons mix those activations into ten scores.</p>`],
    ],
    questions:[
      number("A hidden neuron has score −2.4 before ReLU. What value reaches the next layer?",0,"ReLU returns the larger of zero and the score.","Negative scores are clipped to zero.", {"2.4":"ReLU doesn’t take the absolute value. It turns negative scores off."}),
      choice("Why can the two hidden units solve XOR?",["They give the model more input pixels","They memorize all four labels as biases","ReLU keeps opposite detectors from cancelling"],2,"Compare the output for one light with and without the gate.",["We used the same two input pixels throughout.","Both biases are zero here.","Each unit contributes only when its own pattern is present."]),
    ],
  },
  {
    id:"loss", name:"Probability & loss", title:"How wrong was the guess?", minutes:10,
    intro:"The writer drew a 3. Adjust two competing scores and watch the cost of a confident mistake.",
    steps:[
      ["Turn scores into shares", `Imagine a smaller network choosing only between 3 and 8. Its raw scores, also called logits, can be negative. <b>Softmax</b> exponentiates each score and divides by the total. This gives positive shares that sum to one.
      <div class="formula">p(3) = <em>eᵃ</em> / (<em>eᵃ</em> + <i>eᵇ</i>)</div>
      Here a is the score for 3 and b is the score for 8. The constant e is about 2.718. Equal scores split the vote evenly. Add 1 to both scores and the common factor e cancels out. With ten digits, all ten terms go in the denominator.`],
      ["Put a price on confidence", `Accuracy counts correct guesses. <b>Cross-entropy loss</b> asks how much probability went to the true label. For one labeled example we take the negative natural logarithm of that probability.
      <div class="formula">loss = −ln(<em>p(true digit)</em>)</div>
      If p falls from 0.9 to 0.1, loss rises from about 0.11 to 2.30. Across examples we average these penalties. Training can improve that average even when the winning labels stay the same. A confident model can still be wrong.`],
    ],
    questions:[
      number("Ten digit scores are all equal. What probability does softmax assign to digit 6? Enter a fraction or decimal.",.1,"Divide one unit of probability among ten equal choices.","Each digit receives 1/10, regardless of the common score.",{"10":"Use a proportion between zero and one."}),
      choice("The correct label is 3. One model assigns it 0.2, another 0.01. Both predict 8. Which incurs more loss?",["The 0.01 model","The 0.2 model","They tie"],0,"What happens to −ln(p) as p approaches zero?",["The much smaller share for the true label gets a larger penalty.","Giving the right label more probability reduces loss.","Accuracy ties here. Loss distinguishes the two mistakes."]),
    ],
  },
  {
    id:"gradient", name:"Backpropagation", title:"Learn from one mistake", minutes:12,
    intro:"Trace the error back to a single weight. Make one update, then check whether it helped the true digit.",
    steps:[
      ["Follow the error backward", `A <b>gradient</b> tells you how much the loss would change for a tiny increase in a parameter. For softmax with cross-entropy, the gradient at each score is its probability minus its target. The target is 1 for the true class and 0 for the others.
      <div class="formula">score gradient = <em>p</em> − target<br>weight gradient = (p − target) × <i>input</i></div>
      Why multiply? Increasing the weight by 0.01 moves the score by 0.01 times the input. This is the chain rule. At p = 0.5 with target 1 and input 0.8, the weight gradient is −0.4. A larger weight should reduce this loss.`],
      ["Reach the hidden layer", `A hidden unit can feed many scores. Multiply each score gradient by the connecting weight, then add those products. When its ReLU was off, pass zero back instead. We use zero at the exact corner, too.
      <div class="formula">active unit: (−0.5 × 2) + (0.5 × 1) = −0.5</div>
      For an incoming pixel of 0.8, the gradient of its hidden weight is −0.5 × 0.8 = −0.4. Reusing the forward activations to work backward like this is <b>backpropagation</b>.`],
      ["Take a downhill step", `Subtract a small multiple of the gradient. That multiple is the <b>learning rate</b>, written η.
      <div class="formula">wₙₑₓₜ = w − <strong>η</strong> × gradient</div>
      Starting at 0 with rate 0.5 and gradient −0.4 gives 0.2. The lab freezes the other score at zero. In training we average the gradients over a group of examples and update all weights and biases together. A very large step can overshoot a useful solution.`],
    ],
    questions:[
      number("Start at w = 1. The gradient is −0.6 and the learning rate is 0.5. What’s the next weight?",1.3,"Subtract the product of the learning rate and gradient.","1 − 0.5 × (−0.6) = 1.3. Subtracting a negative moves up.",{"0.7":"The gradient is negative. Subtracting it increases the weight.","0.3":"That’s the size of the update. Start from 1."}),
      choice("The score before a hidden ReLU is −1. What gradient does this example send through that gate?",["The full downstream gradient","Zero","The negative of the gradient"],1,"Changing a negative score by a tiny amount leaves its output flat.",["Only a positive score opens this gate.","The output remains zero for nearby negative scores.","The gate blocks the signal. It doesn’t reverse it."]),
    ],
  },
  {
    id:"training", name:"Train & compare", title:"Train your own network", minutes:12,
    intro:"Start with a linear model. Then add a hidden layer and run the same experiment again. Which model would you trust with new handwriting?",
    steps:[
      ["Give each example a job", `The UCI dataset contains 5,620 labeled scans. We shuffle the original development set once, using a fixed seed. We learn weights from <em>3,000 training examples</em> and compare designs on <i>823 validation examples</i> from the same pool of writers.
      <p>The remaining <strong>1,797 test examples</strong> come from 13 different writers. Leave these alone until the final project. Choosing settings based on a test result turns the test into another validation set.</p>`],
      ["Read a training run", `One <b>epoch</b> is a full pass through the training set. Here each batch has up to 32 drawings. One epoch takes 94 updates. After each pass, we measure both losses with the new weights.
      <p>If both losses stay high, try more passes or a larger learning rate. If training loss falls while validation loss consistently rises, the model may be overfitting. A wider model can learn more patterns, but that doesn’t promise a better result.</p>`],
      ["Make a fair comparison", `Keep the learning rate and epochs fixed while changing only hidden width. Compare <b>validation accuracy</b> first. For a close tie, check loss and size. One hidden layer of 16 neurons uses (64 + 1) × 16 + (16 + 1) × 10 = 1,210 parameters including biases. A linear baseline uses 650.
      <p>Training starts from a repeatable seed. Run at least two designs before the final project. A difference of one validation example is weak evidence.</p>`],
    ],
    questions:[
      number("A run goes for 3 epochs over 3,000 examples, in batches of up to 32. How many updates are made?",282,"Round up 3000/32 for one epoch, then multiply by 3.","94 batches per pass × 3 passes = 282 updates.",{"94":"That covers only the first epoch.","9000":"That’s the number of examples processed. There’s one update per batch."}),
      choice("Training loss keeps falling, but validation loss rises for five passes. What would you try first?",["Train much longer","Choose settings with the test set","Compare an earlier stopping point on validation data"],2,"Which curve tells you how well this design handles unused examples?",["That may make the gap worse.","Save the test set for one final evaluation.","An earlier checkpoint can generalize better even with higher training loss."]),
    ],
  },
  {
    id:"project", name:"Final project", title:"The handwriting test", minutes:10,
    intro:"A team can review at most 10% of scans. The rest must have an error rate below 2%. Choose a model and a review policy, then test both on new writers. Your job is to make the right recommendation, even if the model falls short.",
    steps:[], questions:[],
  },
];

export function exam(result, policy) {
  const errors = result.total - result.correct;
  const {accepted, deferred, total, wrong, meets} = policy;
  const decision = !accepted ? "No scans were handled automatically." :
    (wrong*50 >= accepted ? "Too many errors among automatic decisions. " : "Automatic error is below 2%. ") +
    (deferred*10 > total ? "The review queue exceeds capacity." : "The review queue fits the budget.");
  return [
    number("Before applying the review policy, how many of the 1,797 digits did the model get wrong?", errors,
      "Subtract the number correct from the number tested.", result.total + " minus " + result.correct + " gives " + errors + " errors."),
    choice("What would you tell the scanning team?",[
      "It met both targets on this sample. Check performance on live scans before relying on it.",
      "At least one target failed. Revise the design and test on fresh writers.",
      "Tune repeatedly on these same test writers until the score clears the target."
    ], meets ? 0 : 1, "Check both limits. Which cases belong in the denominator of each rate?", [
      decision,
      decision,
      "That would make this score optimistic. You need fresh evaluation data after tuning."
    ]),
  ];
}
