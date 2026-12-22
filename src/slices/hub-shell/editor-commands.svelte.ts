import { createContext, type Component } from 'svelte';
import { provideExperimentGuard } from './experiment-guard.svelte.ts';
import type { Position } from './editor-entry.client.ts';

export const EDIT_ACTIONS = [
	{ name: 'insert', label: '장면 넣기' },
	{ name: 'addBeat', label: '멈춤점 추가' },
	{ name: 'undo', label: '되돌리기' },
	{ name: 'redo', label: '다시 실행' },
	{ name: 'save', label: '저장' }
] as const;
export type EditorAction = (typeof EDIT_ACTIONS)[number]['name'];

type Dispatch = (name: EditorAction) => void;
const [currentEditor, provideEditor] = createContext<{
	readonly active: boolean;
	attach(run: Dispatch, dirty: () => boolean): () => void;
	send(name: EditorAction): void;
}>();

export { currentEditor };

/** 현재 틀 안에서만 명령을 보낸다. 이전 편집기의 해제가 다음 편집기의 등록을 풀지 않는다. */
export function shareEditor() {
	let dispatch = $state<Dispatch>();
	let check = $state<() => boolean>();
	provideExperimentGuard(() => check?.() ?? false);
	return provideEditor({
		get active() { return dispatch !== undefined; },
		attach(run, dirty) {
			check = dirty;
			dispatch = run;
			return () => {
				if (dispatch !== run) return;
				dispatch = undefined;
				check = undefined;
			};
		},
		send(name) { dispatch?.(name); }
	});
}

/** 편집기 세대의 내부 자료는 그대로 전달하고, 틀은 세대 id만 읽는다. */
export type EntryProps<G extends { id: string }, P> = {
	id: string;
	workspace?: string;
	eventsUrl: string;
	screen: { generation: G; previews: P } | null;
	Editor: Component<{
		generation: G;
		previews: P;
		id: string;
		workspace?: string;
		asset?: string;
		position: Position | null;
		onposition(position: Position | null): void;
		ondirty(dirty: boolean): void;
		decks: number;
		library: number;
		reconnected: number;
		command: { name: EditorAction; serial: number } | null;
	}>;
};
