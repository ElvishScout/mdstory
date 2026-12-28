import type { StoryDecision, StoryStep } from "../src/core/session.js";

/**
 * Drives a play generator to completion, answering every yielded step with
 * `respond`. Returns the steps that were yielded, in order.
 */
export async function drive(
  gen: AsyncGenerator<StoryStep, unknown, StoryDecision>,
  respond: (step: StoryStep) => StoryDecision | Promise<StoryDecision>,
): Promise<StoryStep[]> {
  const steps: StoryStep[] = [];
  let step = await gen.next();
  while (!step.done) {
    steps.push(step.value);
    step = await gen.next(await respond(step.value));
  }
  return steps;
}
