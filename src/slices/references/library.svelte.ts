/** 같은 작업 공간 안에서만 파일별 초안과 태그를 공유한다. */
import { SvelteMap } from 'svelte/reactivity';
import { readLibraryItem, type LibraryItemJson, type ItemPatchJson } from './catalog.client.ts';
import { prepareJudgment, readCatalog, type Catalog, type Readers, type Statement, type StatementPatch } from './browser.client.ts';
import { createEditor, type Editor } from './editor.svelte.ts';
import { settleOnLoad } from './removal.svelte.ts';
import { errorMessage } from './screen.wire.ts';

const unreadable = '참고 목록을 불러오지 못했습니다.';
/** 목록을 이만큼 기다려도 답이 없으면 불러오지 못한 것으로 알린다. */
const ANSWER_MS = 60_000;

/** 재조회 때도 화면이 쓰던 Editor 인스턴스는 유지한다. */
export function librarySession(api: string, readers: Readers) {
	let catalog = $state.raw<Catalog | null>(null);
	let error = $state('');
	/** 서버가 준 까닭. 화면이 정한 문장 뒤에 접어 둔다. */
	let detail = $state('');
	let revision = $state(0);
	const items = new SvelteMap<string, Editor<LibraryItemJson, ItemPatchJson>>();
	const statements = new SvelteMap<string, Editor<Statement, StatementPatch>>();

	const controller = new AbortController();
	let sequence = 0;
	let selected = '';

	/** 작업 공간 이동과 화면 해제 뒤에는 결과를 버린다. */
	function stop() {
		controller.abort();
	}

	/** 마지막 조회에 실패하면 권한이 확인될 때까지 저장을 잠근다. */
	function writable() {
		return !error && catalog?.writable === true;
	}

	/** 각 파일은 자신을 읽은 ETag만 받는다. */
	function port(path: string) {
		return {
			url: api + '/' + path, signal: controller.signal, writable: () => writable(),
			saved: refresh
		};
	}

	let last = Promise.resolve();
	/** 저장 하나가 몇 초씩 걸린다. 다음 항목을 판정하는 동안 뒤에서 누른 차례대로 보내고, 앞의 것이 실패해도 이어 간다. */
	function inTurn(job: () => Promise<void>) {
		return last = last.then(job);
	}

	/** 목록에 실린 원문과 태그로 바로 연다. 목록을 읽지 못했거나 앞의 확인이 실패했으면 파일을 읽는다. */
	function open(id: string | undefined) {
		selected = id ?? '';
		if (!id) return;
		let editor = items.get(id);
		if (!editor) {
			editor = createEditor<LibraryItemJson, ItemPatchJson>({
				...port('items/' + id), inTurn,
				prepare: (base, draft, latest) => prepareJudgment(base, draft, latest, catalog?.reasons),
				parse: (raw) => {
					const data = catalog;
					if (!data) return null;
					// 저장한 원문은 서버가 같은 커밋의 이유 목록과 대조했다. 방금 더한 이유는 이 화면의 목록에 아직 없을 수 있다.
					const found = readLibraryItem(`library/items/${id}.json`, raw, null, data.items.map((item) => item.id));
					return found.ok ? found.value : null;
				}
			});
			items.set(id, editor);
		}
		const found = catalog?.items.find((item) => item.id === id);
		const tag = catalog?.tags.get('items/' + id);
		if (error || editor.readError || !found || !tag) void editor.refresh();
		else if (!editor.base) editor.catalogReader()(found, tag);
	}

	/** 진술을 표시할 때 태그도 확인한다. */
	function sentence(id: string) {
		const editor = createEditor<Statement, StatementPatch>({
			...port('statements/' + id),
			parse: (raw) => readers.statement(id, raw, catalog?.sets.map((set) => set.id) ?? [])
		});
		statements.set(id, editor);
		return editor;
	}

	/** 지운 참고의 초안은 남은 초안으로 세지 않는다. 되돌리면 같은 편집기를 다시 넣고, 되살아난 파일을 읽어 맞춘다. */
	function forget(id: string) {
		const editor = items.get(id);
		items.delete(id);
		if (!editor?.draft) return;
		return () => {
			if (items.get(id)?.draft) return;
			items.set(id, editor);
			void editor.refresh();
		};
	}

	let reading: Promise<string | null | undefined> | undefined;

	function refresh() {
		return reading = load();
	}

	/** 그사이 알림을 받고 시작한 조회까지 기다린다. 먼저 시작한 조회의 답은 버려지므로 그것만 기다리면 방금 저장한 것이 목록에 없을 수 있다. */
	async function reread() {
		void refresh();
		for (let seen: typeof reading; seen !== reading;) {
			seen = reading;
			await seen;
		}
	}

	/** 늦게 도착한 이전 목록과 읽기 권한은 적용하지 않는다. */
	async function load() {
		const mine = ++sequence;
		const { signal } = controller;
		const settle = settleOnLoad();
		const receivers = new SvelteMap(Array.from(statements, ([id, editor]) => [id, editor.catalogReader()]));
		const listeners = new SvelteMap(Array.from(items, ([id, editor]) => [id, editor.catalogReader()]));
		try {
			const response = await fetch(api, { signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]), cache: 'no-store', redirect: 'error' });
			const raw: unknown = await response.json().catch(() => null);
			if (mine !== sequence || signal.aborted) return;
			const received = response.headers.get('X-Hub-Event-Revision');
			const data = response.ok ? readCatalog(raw, readers) : null;
			if (!data) {
				error = unreadable;
				detail = errorMessage(raw, '');
				return received;
			}
			error = detail = '';
			catalog = data;
			settle();
			revision++;
			for (const { tag, ...item } of data.statements) {
				const receive = receivers.get(item.id) ?? sentence(item.id).catalogReader();
				receive(item, tag);
			}
			const listed = new SvelteMap(data.items.map((item) => [item.id, item]));
			for (const [id, editor] of items) {
				const receive = listeners.get(id);
				const item = listed.get(id);
				const tag = data.tags.get('items/' + id);
				if (id !== selected && !editor.draft) items.delete(id);
				else if (receive && item && tag) receive(item, tag);
				else void editor.refresh();
			}
			return received;
		} catch {
			if (signal.aborted || mine !== sequence) return;
			error = unreadable;
			detail = '';
		}
	}

	return {
		get catalog() { return catalog; },
		/** 커밋과 겹친 조회는 실패할 수 있다. 다시 읽을 때까지는 마지막 목록이 알린 잠금을 믿고 계속 확인한다. */
		get held() { return catalog?.held === true; },
		get drafting() { return [...items.values(), ...statements.values()].some((editor) => editor.draft); }, get error() { return error; }, get detail() { return detail; }, get revision() { return revision; },
		items, statements, open, forget, stop, refresh, reread
	};
}
