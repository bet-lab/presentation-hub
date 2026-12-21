/** 같은 작업 공간 안에서만 파일별 초안과 태그를 공유한다. */
import { SvelteMap } from 'svelte/reactivity';
import { readLibraryItem, type LibraryItemJson, type ItemPatchJson } from './catalog.client.ts';
import { readCatalog, type Catalog, type Readers, type Statement, type StatementPatch } from './browser.client.ts';
import { Editor } from './editor.svelte.ts';
import { errorMessage } from './screen.wire.ts';

/** 재조회 때도 화면이 쓰던 Editor 인스턴스는 유지한다. */
export class LibrarySession {
	catalog = $state.raw<Catalog | null>(null);
	error = $state('');
	revision = $state(0);
	items = new SvelteMap<string, Editor<LibraryItemJson, ItemPatchJson>>();
	statements = new SvelteMap<string, Editor<Statement, StatementPatch>>();
	private api: string;
	private readers: Readers;
	private controller = new AbortController();
	private sequence = 0;

	/** 주소는 레이아웃이 연 작업 공간에서 만든다. */
	constructor(api: string, readers: Readers) {
		this.api = api;
		this.readers = readers;
	}

	/** 작업 공간 이동과 화면 해제 뒤에는 결과를 버린다. */
	stop() {
		this.controller.abort();
	}

	/** 마지막 조회에 실패하면 권한이 확인될 때까지 저장을 잠근다. */
	get writable() {
		return !this.error && this.catalog?.writable === true;
	}

	/** 각 파일은 자신을 읽은 ETag만 받는다. */
	private port(path: string) {
		return {
			url: this.api + '/' + path, signal: this.controller.signal, writable: () => this.writable,
			saved: () => void this.refresh()
		};
	}

	/** 처음 연 항목과 열어 두었던 항목 모두 세부 파일을 읽는다. */
	open(id: string) {
		let editor = this.items.get(id);
		if (!editor) {
			editor = new Editor<LibraryItemJson, ItemPatchJson>({
				...this.port('items/' + id),
				parse: (raw) => {
					const data = this.catalog;
					if (!data) return null;
					const found = readLibraryItem(`library/items/${id}.json`, raw, data.reasons, data.items.map((item) => item.id));
					return found.ok ? found.value : null;
				}
			});
			this.items.set(id, editor);
		}
		void editor.refresh();
	}

	/** 진술을 표시할 때 태그도 확인한다. */
	private sentence(id: string) {
		const editor = new Editor<Statement, StatementPatch>({
			...this.port('statements/' + id),
			parse: (raw) => this.readers.statement(id, raw, this.catalog?.sets.map((set) => set.id) ?? [])
		});
		this.statements.set(id, editor);
		return editor;
	}

	/** 늦게 도착한 이전 목록과 읽기 권한은 적용하지 않는다. */
	async refresh() {
		const mine = ++this.sequence;
		const { signal } = this.controller;
		try {
			const response = await fetch(this.api, { signal, cache: 'no-store', redirect: 'error' });
			const raw: unknown = await response.json().catch(() => null);
			if (mine !== this.sequence || signal.aborted) return;
			const data = response.ok ? readCatalog(raw, this.readers) : null;
			if (!data) {
				this.error = errorMessage(raw, '참고 목록을 읽지 못했습니다.');
				return;
			}
			this.error = '';
			this.catalog = data;
			this.revision++;
			for (const item of data.statements) {
				void (this.statements.get(item.id) ?? this.sentence(item.id)).refresh();
			}
			for (const editor of this.items.values()) void editor.refresh();
		} catch {
			if (!signal.aborted && mine === this.sequence) this.error = '참고 목록을 읽지 못했습니다.';
		}
	}
}
