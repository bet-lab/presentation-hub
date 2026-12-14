import type { SceneId, StopIndex } from './scene-id.values.ts';
import { Advancing, Finished, Holding, type Step } from './step.model.ts';

export const advance = (step: Step, last: StopIndex): Step => {
	if (step instanceof Holding) return new Advancing(step.scene, step.at, step.at.next());
	if (step instanceof Advancing) return step.to === last ? new Finished(step.scene) : new Holding(step.scene, step.to);
	if (step instanceof Finished) return step;
	const unreachable: never = step;
	return unreachable;
};

export const plan = (steps: readonly Step[], last: StopIndex) => ({
	next: steps.map((step) => advance(step, last)),
	scenes: new Map<SceneId, Step>(steps.map((step) => [step.scene, step]))
});
