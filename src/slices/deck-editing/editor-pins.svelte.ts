import { createContext, type Component, type Snippet } from 'svelte';
import type { EditorPosition, EditorView } from './editor.client.ts';
import type { elementPoint } from './element-summary.client.ts';
import type { DeckSaveState } from './save.client.ts';

export type Address = {
	get(name: string): string | null;
	set(name: string, value: string | null, options: { shallow: boolean }): Promise<void>;
};

/** 잠긴 동안 다시 읽을 상태만 건넨다. 무엇을 읽는지는 주입한 부품이 안다. */
type KeepDrafts = (session: { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> }) => void;

/** 편집 화면이 이미 듣는 알림 연결을 부품도 나눠 쓴다. */
type OpenEvents = (url: string) => EventTarget & { readonly readyState: number; close(): void };

export type PinPanel = {
	active: boolean;
	/** 덱 편집이 잠겨 있어도 새 요청은 남길 수 있다. */
	canCreate: boolean;
	/** 그림을 가리키며 같은 요청에 번호를 붙이고 있다. */
	pointing: boolean;
	expanded: boolean;
	selection: string | null;
	/** 화면의 영역을 가리키는 열린 요청의 수. 비율을 바꾸면 그 자리가 어긋날 수 있다. */
	regions: number;
	/** 그 구간들을 가리키는 열린 요청의 수. 구간을 다른 덱으로 옮겨도 요청은 원래 덱에 남는다. */
	requests(segments: readonly string[]): number;
	tools: Snippet;
	/** 이미 고른 요소에서 요청을 시작한다. 무대가 아직 재고 있는 동안에는 null이다. */
	element: Snippet<[ReturnType<typeof elementPoint>]>;
	side: Snippet;
	overlay: Snippet<[HTMLIFrameElement | null]>;
};

/** 편집기에는 덮개와 옆 칸만 건넨다. 요청 형식과 알림은 주입한 부품이 맡는다. */
export const [editorPins, provideEditorPins] = createContext<{
	address: Address;
	keepDrafts: KeepDrafts;
	openEvents: OpenEvents;
	Composer: Component<{
		view: EditorView;
		address: Address;
		keepDrafts: KeepDrafts;
		openEvents: OpenEvents;
		save: DeckSaveState;
		offline: boolean;
		busy: boolean;
		/** 사람이 알아볼 구간의 이름. 덱에 없는 구간이면 없다. */
		name(segment: string): string | undefined;
		select(position: EditorPosition): void;
		flush(): Promise<void>;
		dirty(value: boolean): void;
		children: Snippet<[PinPanel]>;
	}>;
}>();
