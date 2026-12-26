import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { createPictureShelf } from './picture-shelf.client.ts';

/** 이 탭의 작은 그림. 목록과 버전 줄, 고르기 화면이 함께 쓴다 */
export const shelf = createPictureShelf({ kept: new SvelteMap(), failed: new SvelteSet() });
