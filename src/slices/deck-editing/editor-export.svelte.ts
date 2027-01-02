import { createContext, type Component } from 'svelte';
import type { OpenEvents } from './slide-source.svelte.ts';

/** 덱 목록과 같은 창을 연다. 슬라이드 메뉴에서 열 때만 고른 구간을 넘긴다. */
export const [editorExport, provideEditorExport] = createContext<Component<{
	workspace?: string; openEvents: OpenEvents;
}, { show(id: string, restore: () => void, chosen?: readonly string[]): void }>>();
