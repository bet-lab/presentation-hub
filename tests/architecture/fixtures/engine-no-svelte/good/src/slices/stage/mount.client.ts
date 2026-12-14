import { defineScene } from '@presentation-hub/scene-kit/core';
import type { Scene } from '../../scene-kit/core.ts';

export const mountScene = (scene: Scene): Scene => defineScene(scene);
