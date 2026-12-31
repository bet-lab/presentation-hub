import { SvelteMap } from 'svelte/reactivity';
import { catalogOf, confirmed, readListed, readTheme, themeSubmission, type Catalog } from './comparison.client.ts';
import type { ThemeMeta, ThemePatch } from './theme.wire.ts';

type Version = { tag: string; value: ThemeMeta };

/** 다른 화면의 편집기에는 파일 하나와 사용 권한만 넘긴다. */
type FileEditor = {
	readonly base: Version | null; readonly remote: Version | null; readonly draft: ThemePatch | null;
	readonly editable: boolean; readonly saving: boolean; readonly saved: boolean;
	readonly failure: string; readonly readError: string;
	change: (patch: ThemePatch | null) => void;
	refresh: () => Promise<void>; reload: () => Promise<void>; discard: () => void; submit: (approved?: string) => Promise<void>;
};

export type OpenEditor = (port: {
	url: string; signal: AbortSignal; parse: (raw: unknown) => ThemeMeta | null;
	writable: () => boolean; saved: () => Promise<unknown>; confirmed: (actual: ThemeMeta, sent: ThemePatch) => boolean;
}) => FileEditor;

/** 파일 편집기는 한 번 보낸 변경을, 테마는 까닭까지 포함한 사용자의 원래 선택을 기억한다. */
function themeEditor(file: FileEditor) {
	let intent = $state.raw<{ base: Version; draft: ThemePatch }>();
	let partial = $state(false);
	let mismatch = $state(false);
	let checking = $state.raw<ReturnType<typeof themeSubmission>>();
	const latest = $derived(file.remote ?? file.base);
	const remote = $derived(intent && latest && (mismatch || intent.base.tag !== latest.tag) ? latest : null);
	const plan = $derived(intent && latest && themeSubmission(intent.base.value, latest.value, intent.draft));

	function discard() {
		if (file.saving || checking) return;
		file.discard();
		intent = undefined;
		partial = mismatch = false;
	}

	function change(patch: ThemePatch | null) {
		if (!file.editable || !file.base || checking) return;
		if (!patch) return discard();
		intent = { base: intent?.base ?? file.base, draft: patch };
		file.change(patch);
	}

	/** 204 직후 읽기가 실패하거나 더 늦은 알림이 오면 그 파일을 확인할 때까지 보류한다. */
	function verify() {
		if (!checking || file.saving || !file.base || file.readError) return;
		if (file.draft && !file.failure) return;
		const sent = checking;
		checking = undefined;
		if (file.draft) return;
		mismatch = !sent.matches(file.base.value);
		if (mismatch) return;
		const draft = sent.remaining(file.base.value);
		partial = !!draft;
		intent = draft ? { base: file.base, draft } : undefined;
		if (draft) file.change(draft);
	}

	async function submit(approved?: string) {
		if (!file.editable || file.readError || checking || !plan || approved !== remote?.tag) return;
		if (!plan.send) return discard();
		checking = plan;
		file.change(plan.send);
		await file.submit(file.remote?.tag);
		verify();
	}

	return {
		get base() { return intent?.base ?? file.base; }, get remote() { return remote; },
		get draft() { return intent?.draft ?? null; }, get saved() { return !intent && file.saved; },
		get editable() { return file.editable && !checking; }, get saving() { return file.saving; },
		get partial() { return partial; }, get split() { return !!plan?.split; },
		get failure() { return mismatch ? '저장한 뒤 확인한 값이 다릅니다.' : file.failure; },
		get readError() { return file.readError; },
		change, discard, submit,
		async refresh() {
			// 저장 도중 온 알림은 submit의 확인 GET과 그 뒤의 목록 갱신이 처리한다.
			if (file.saving) return;
			await file.refresh();
			verify();
		},
		async reload() {
			await file.reload();
			verify();
		}
	};
}

export type ThemeEditor = ReturnType<typeof themeEditor>;

/** 초안과 그 태그는 같은 작업 공간, 같은 테마 안에서만 보존한다. */
export function comparisonSession(api: string, openEditor: OpenEditor) {
	let catalog = $state.raw<Catalog>();
	let problem = $state('');
	const editors = new SvelteMap<string, ThemeEditor>();
	const controller = new AbortController();
	const { signal } = controller;
	/** 마지막 목록 조회를 시작한 때의 판이다. 읽지 못했으면 null이다. */
	let latest: Promise<string | null> | undefined;
	let turn = $state(0);
	let settledTurn = $state(0);
	let current = '';

	function writable(id: string) {
		return !problem && id !== 'default' && !!catalog?.writable && catalog.themes.some((row) => row.id === id);
	}

	function open(id: string) {
		current = id;
		let editor = editors.get(id);
		if (!editor) {
			editor = themeEditor(openEditor({
				url: api + '/' + encodeURIComponent(id), signal, confirmed,
				writable: () => writable(id), saved: refresh,
				parse: (raw) => catalog ? readTheme(id, raw, catalog.reasons) : null
			}));
			editors.set(id, editor);
		}
		void editor.refresh();
	}

	/** 겹치면 앞 조회의 답은 버려진다. 부른 쪽이 새 목록을 보고 이어서 일하도록 마지막 조회까지 기다린다. */
	async function refresh() {
		latest = load();
		let reading;
		do await (reading = latest);
		while (reading !== latest);
	}

	async function load(): Promise<string | null> {
		const request = ++turn;
		try {
			const { data, revision } = await readListed(api, signal);
			const next = catalogOf(data);
			if (signal.aborted || request !== turn) return null;
			catalog = next;
			problem = '';
			for (const [id, editor] of editors) {
				if (id === current || editor.draft) void editor.refresh();
				else if (!editor.saving) editors.delete(id);
			}
			return revision;
		} catch {
			if (!signal.aborted && request === turn) problem = '테마 목록을 불러오지 못했습니다.';
			return null;
		} finally {
			if (!signal.aborted && request > settledTurn) settledTurn = request;
		}
	}

	/** 구독한 때의 판이 마지막 조회의 판과 다르거나 판을 모르면 그 사이에 빠진 알림이 있을 수 있다. */
	async function missed(greeting: string) {
		const reading = latest;
		const revision = await reading;
		// 기다리는 사이에 시작한 조회는 구독보다 늦어 빠진 것이 없다.
		return latest === reading && (!revision || greeting !== 'greeting:' + revision);
	}

	return {
		get catalog() { return catalog; }, get problem() { return problem; },
		get refreshing() { return turn > settledTurn; },
		/** 커밋과 겹친 조회는 실패할 수 있다. 다시 읽을 때까지는 마지막 목록이 알린 잠금을 믿고 계속 확인한다. */
		get held() { return catalog?.held === true; },
		get drafting() { return [...editors.values()].some((editor) => editor.draft); },
		editor: (id: string) => editors.get(id), writable, open, refresh, missed, stop: () => controller.abort()
	};
}

/** 보이는 그림부터 몇 장씩만 청한다. 돌려준 함수를 부르면 줄에서 빠지거나 차지한 자리를 내놓는다. */
export type WatchPicture = (image: HTMLImageElement, src: string) => () => void;

export type Directory = { sets: { id: string; name: string }[] };
export type PageProps<Book extends Directory> = {
	manage?: (trigger: HTMLElement, closed: () => void) => void;
	eventsUrl: string; query: string; move: (search: `?${string}`) => Promise<void>;
	generation: { id: string | null; scenes: string[]; themeErrors: { theme: string; message: string }[]; themeStyles: Record<string, string> } | null;
	pending: boolean; refresh: () => Promise<void>; openEditor: OpenEditor;
	keepDrafts: (session: { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> }) => void;
	/** 같은 주소를 듣는 다른 부품과 연결 하나를 나눠 쓴다. */
	openEvents: (url: string) => EventTarget & { readonly readyState: number; close(): void };
	watchPicture: WatchPicture; readDirectory: (raw: unknown) => Book | null; format: (target: unknown) => string | null;
	requests: import('svelte').Snippet<[{ theme: string }, boolean | null, {
		label: string; basis: { picture: string; canvas: { w: number; h: number } }; stop: number; unfold?: (theme: string) => void;
		render: import('svelte').Snippet<[import('svelte').Snippet<[HTMLIFrameElement]>]>;
	} | undefined]>;
	Sources: import('svelte').Component<{
		theme: ThemeMeta; directory: Book | null; format: (target: unknown) => string | null;
		source: { id: string | null; scenes: string[]; prefix: string; revision: number };
		onopen: (value: boolean) => void;
		/** 한 줄로 접어 둔다. 누르면 펴진다 */
		folded: boolean;
	}>;
};
