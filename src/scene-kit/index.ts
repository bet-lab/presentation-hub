// 장면이 쓰는 전체 면(`@presentation-hub/scene-kit`). Svelte 없는 면(core) 전부에 Svelte 어댑터를 더한다.
export * from './core.ts';
export { svelteScene, useHold } from './svelte-scene.svelte.ts';
