import { createContext, type Component } from 'svelte';
import { provideExperimentGuard } from './experiment-guard.svelte.ts';
import type { Events, Position } from './editor-entry.client.ts';
import { choosingAt } from './pages.values.ts';

/** reads는 덱을 바꾸지 않아 쓰기 권한이 없어도 하는 일이다 */
export const EDIT_ACTIONS = [
	{ name: 'insert', label: '슬라이드 추가', reads: false },
	{ name: 'addBeat', label: '멈춤 지점 추가', reads: false },
	{ name: 'play', label: '이 슬라이드 재생', reads: true },
	{ name: 'undo', label: '되돌리기', reads: false },
	{ name: 'redo', label: '다시 실행', reads: false },
	{ name: 'save', label: '저장', reads: false },
	{ name: 'present', label: '이 장면부터 발표', reads: true },
	{ name: 'presentAll', label: '처음부터 발표', reads: true }
] as const;
export type EditorAction = (typeof EDIT_ACTIONS)[number]['name'];
const CHOOSING: readonly EditorAction[] = ['undo', 'redo', 'save'];

/** 그 화면이 받는 명령. 버전 고르기 화면은 버전을 바꾼 것을 되돌리고 저장할 뿐이다 */
export const actionsAt = (routeId: string | null) => choosingAt(routeId) ? EDIT_ACTIONS.filter(({ name }) => CHOOSING.includes(name)) : EDIT_ACTIONS;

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
	/** 같은 주소를 듣는 요청 부품과 연결 하나를 나눠 쓴다. */
	openEvents: (url: string) => Events;
	specimenScenes?: readonly string[];
	screen: { generation: G; previews: P } | null;
	/** 세대가 아직 없을 때 마지막 빌드의 실패. 알림이 전하는 것과 같은 꼴이다 */
	unbuilt?: object | null;
	/** 지금 그 덱이 없다. 처음부터 없으면 편집기 대신 없는 덱이라고 말한다 */
	missing?: boolean;
	Editor: Component<{
		generation: G;
		previews: P;
		id: string;
		workspace?: string;
		asset?: string;
		template?: { scene: string | null; taken(): void; cancel(): void };
		/** 다른 화면이 이 덱에 넣으라고 보낸 장면. 편집기가 받아 처리하면 taken 을 부른다 */
		arrival?: { scene: string; asset?: string; atEnd: boolean; taken(): void };
		position: Position | null;
		onposition(position: Position | null): void;
		ondirty(dirty: boolean): void;
		reread(): Promise<void>;
		decks: number;
		saved: { tag: string | null } | null;
		library: number;
		reconnected: number;
		command: { name: EditorAction; serial: number } | null;
	}>;
};
