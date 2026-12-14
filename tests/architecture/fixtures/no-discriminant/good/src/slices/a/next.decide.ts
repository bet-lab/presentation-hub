import { Finished, Holding, type Step } from './step.model.ts';

export const finish = (step: Step): Step => (step instanceof Holding ? new Finished(step.scene) : step);
