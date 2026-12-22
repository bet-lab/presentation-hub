import { SvelteMap } from 'svelte/reactivity';
import { catalogOf, confirmed, readJson, readTheme, type Catalog } from './comparison.client.ts';
import type { ThemeMeta, ThemePatch } from './theme.wire.ts';

type Version = { tag: string; value: ThemeMeta };

/** 다른 화면의 편집기에는 파일 하나와 사용 권한만 넘긴다. */
export type ThemeEditor = {
	readonly base: Version | null; readonly remote: Version | null; readonly draft: ThemePatch | null;
	readonly editable: boolean; readonly saving: boolean; readonly saved: boolean;
	readonly failure: string; readonly readError: string;
	change: (patch: ThemePatch | null) => void;
	refresh: () => Promise<void>; discard: () => void; submit: (approved?: string) => Promise<void>;
};

export type OpenEditor = (port: {
	url: string; signal: AbortSignal; parse: (raw: unknown) => ThemeMeta | null;
	writable: () => boolean; saved: () => void; confirmed: (actual: ThemeMeta, sent: ThemePatch) => boolean;
}) => ThemeEditor;

/** 초안과 그 태그는 같은 작업 공간, 같은 테마 안에서만 보존한다. */
export function comparisonSession(api: string, openEditor: OpenEditor) {
	let catalog = $state.raw<Catalog>();
	let problem = $state('');
	const editors = new SvelteMap<string, ThemeEditor>();
	const controller = new AbortController();
	const { signal } = controller;
	let latest = 0;
	let current = '';

	function writable(id: string) {
		return !problem && id !== 'default' && !!catalog?.writable && catalog.themes.some((row) => row.id === id);
	}

	function open(id: string) {
		current = id;
		let editor = editors.get(id);
		if (!editor) {
			editor = openEditor({
				url: api + '/' + encodeURIComponent(id), signal, confirmed,
				writable: () => writable(id), saved: () => void refresh(),
				parse: (raw) => catalog ? readTheme(id, raw, catalog.reasons) : null
			});
			editors.set(id, editor);
		}
		void editor.refresh();
	}

	async function refresh() {
		const request = ++latest;
		try {
			const data = catalogOf(await readJson(api, signal));
			if (signal.aborted || request !== latest) return;
			catalog = data;
			problem = '';
			for (const [id, editor] of editors) {
				if (id === current || editor.draft) void editor.refresh();
				else if (!editor.saving) editors.delete(id);
			}
		} catch {
			if (!signal.aborted && request === latest) problem = '테마 목록을 읽지 못했습니다.';
		}
	}

	return {
		get catalog() { return catalog; }, get problem() { return problem; },
		editor: (id: string) => editors.get(id), writable, open, refresh, stop: () => controller.abort()
	};
}

export type Directory = { sets: { id: string; name: string }[] };
export type PageProps<Book extends Directory> = {
	eventsUrl: string; query: string; move: (search: `?${string}`) => Promise<void>;
	generation: { id: string | null; scenes: string[]; themeErrors: { theme: string; message: string }[] } | null;
	pending: boolean; refresh: () => Promise<void>; openEditor: OpenEditor;
	readDirectory: (raw: unknown) => Book | null; format: (target: unknown) => string | null;
	requests: import('svelte').Snippet<[{ theme: string }, boolean]>;
	Sources: import('svelte').Component<{
		theme: ThemeMeta; directory: Book | null; format: (target: unknown) => string | null;
		source: { id: string | null; scenes: string[]; prefix: string; revision: number };
		onopen: (value: boolean) => void;
	}>;
};
