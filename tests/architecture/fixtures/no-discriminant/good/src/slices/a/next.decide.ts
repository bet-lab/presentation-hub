import { Hidden, Shown, type Step } from './step.model.ts';

export const hide = (step: Step): Step => (step instanceof Shown ? new Hidden() : step);
