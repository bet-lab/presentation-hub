import { defineScene } from '@presentation-hub/scene-kit';
import type { Scene } from '@presentation-hub/scene-kit/core';

export const mountScene = (scene: Scene): Scene => defineScene(scene);
