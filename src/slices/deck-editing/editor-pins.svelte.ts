import { createContext, type Component, type Snippet } from 'svelte';
import type { EditorPosition, EditorView } from './editor.client.ts';
import type { DeckSaveState } from './save.client.ts';

type Address = {
	get(name: string): string | null;
	set(name: string, value: string | null, options: { shallow: boolean }): Promise<void>;
};

export type PinPanel = {
	active: boolean;
	expanded: boolean;
	tools: Snippet;
	side: Snippet;
	overlay: Snippet<[HTMLIFrameElement | null]>;
};

/** 편집기에는 덮개와 옆 칸만 건넨다. 요청 형식과 알림은 주입한 부품이 맡는다. */
export const [editorPins, provideEditorPins] = createContext<{
	address: Address;
	Composer: Component<{
		view: EditorView;
		address: Address;
		save: DeckSaveState;
		offline: boolean;
		busy: boolean;
		select(position: EditorPosition): void;
		flush(): Promise<void>;
		dirty(value: boolean): void;
		children: Snippet<[PinPanel]>;
	}>;
}>();
