import { createContext, type Component } from 'svelte';

/** 편집기는 고른 구간만 넘기고 덱 목록과 같은 창을 연다. */
export const [editorExport, provideEditorExport] = createContext<Component<{
	workspace?: string; restore(): void;
}, { show(id: string, chosen: readonly string[]): Promise<void> }>>();
