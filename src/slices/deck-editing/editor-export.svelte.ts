import { createContext, type Component } from 'svelte';
import type { OpenEvents } from './slide-source.svelte.ts';

/** 편집기는 고른 구간만 넘기고 덱 목록과 같은 창을 연다. */
export const [editorExport, provideEditorExport] = createContext<Component<{
	workspace?: string; restore(): void; openEvents: OpenEvents;
}, { show(id: string, chosen: readonly string[]): void }>>();
