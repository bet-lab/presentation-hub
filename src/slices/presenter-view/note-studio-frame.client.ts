import { runQuery } from './run-query.client.ts';
import { readNoteFile, type NoteFile } from './notes.wire.ts';
import { element } from './parts.client.ts';

export type StudioSource = {
	file: NoteFile;
	generation: string;
	scenes: unknown;
	themes: unknown;
	sceneMetas: unknown;
	aspect: string;
};

/** 카드에서 플레이어 세대와 장면 선언만 읽는다. 쓰려는 파일은 같은 판의 편집 API에서만 받는다. */
export async function openStudioSource(path: string, tag: string, signal: AbortSignal): Promise<StudioSource> {
	const match = /^\/api((?:\/w\/[a-z0-9-]+)?\/decks\/([a-z0-9-]+))$/.exec(path);
	if (!match) throw new Error('덱 주소를 확인하세요.');
	const settings = { mode: 'same-origin', redirect: 'error', cache: 'no-store', signal } as const;
	const run = runQuery(new URL(location.href));
	const [deck, card] = await Promise.all([fetch(path, settings), fetch(match[1] + '/card' + run, settings)]);
	if (!deck.ok || !card.ok) throw new Error('슬라이드를 불러오지 못했습니다. 연결을 확인하세요.');
	if (deck.headers.get('etag') !== tag) throw new Error('덱이 바뀌었습니다. 다시 열어 원문을 확인하세요.');
	const raw = await deck.json();
	const file = readNoteFile(raw, match[2]);
	const html = new DOMParser().parseFromString(await card.text(), 'text/html');
	const data = JSON.parse(html.getElementById('ph-boot')?.textContent ?? 'null');
	if (!file || data?.mode !== 'capture' || !/^[a-f0-9]{16}$/.test(data.generation) ||
		data.deck?.id !== match[2] || !(raw.canvas?.w > 0 && raw.canvas?.h > 0)) throw new Error('이 덱의 화면을 열 수 없습니다.');
	const { generation, scenes, themes, sceneMetas } = data;
	// 제외가 있으면 카드에 실린 발표 순서와 전환으로 그린다. 원본의 같은 id에서만 최신 노트를 가져온다.
	if (run || file.segments.some((row) => row.skip)) {
		const shown = readNoteFile(data.deck, match[2]);
		if (!shown) throw new Error('발표할 슬라이드를 확인할 수 없습니다.');
		const byId = new Map(file.segments.map((row) => [row.id, row]));
		shown.segments = shown.segments.map((row) => {
			const original = byId.get(row.id);
			if (!original || (!run && original.skip)) throw new Error('덱이 바뀌었습니다. 다시 열어 확인하세요.');
			return { ...row, notes: original.notes, beats: original.beats };
		});
		return { file: shown, generation, scenes, themes, sceneMetas, aspect: raw.canvas.w + ' / ' + raw.canvas.h };
	}
	return { file, generation, scenes, themes, sceneMetas, aspect: raw.canvas.w + ' / ' + raw.canvas.h };
}

export type ScreenMeasure = { overflow: boolean; lines: Map<string, number> };

/** 실제로 보이는 글의 줄 수와 잘릴 수 있는 영역을 확인한다. 그림으로 그린 글은 판정하지 않는다. */
export function measureScreen(doc: Document, labels: Record<string, string>): ScreenMeasure {
	const visible = [...doc.querySelectorAll<HTMLElement>('.ph-stage')].find(node =>
		!node.inert && node.style.visibility !== 'hidden' && node.style.opacity !== '0');
	if (!visible) throw new Error('화면을 확인하지 못했습니다.');
	const edges = visible.getBoundingClientRect();
	const lines = new Map<string, number>();
	const normalize = (value: string) => value.replace(/\s+/gu, '');
	const walker = doc.createTreeWalker(visible, NodeFilter.SHOW_TEXT);
	const view = doc.defaultView;
	if (!view) throw new Error('화면이 닫혔습니다.');
	const style = (el: HTMLElement) => view.getComputedStyle(el);
	let overflow = false;
	const range = doc.createRange();
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const owner = node.parentElement;
		const text = normalize(node.textContent ?? '');
		if (!owner || !text || !owner.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
		range.selectNodeContents(node);
		const rects = [...range.getClientRects()].filter(r => r.width && r.height);
		if (!rects.length) continue;
		const count = new Set(rects.map(r => Math.round(r.y))).size;
		for (const [key, value] of Object.entries(labels)) {
			if (text === normalize(value)) lines.set(key, count);
		}
		if (rects.some(r => r.left < edges.left - 1 || r.top < edges.top - 1 ||
			r.right > edges.right + 1 || r.bottom > edges.bottom + 1)) overflow = true;
		for (let el: HTMLElement | null = owner; el && el !== visible; el = el.parentElement) {
			if (!el.clientWidth || !el.clientHeight) continue;
			if ((el.scrollHeight > el.clientHeight + 2 && style(el).overflowY !== 'visible') ||
				(el.scrollWidth > el.clientWidth + 2 && style(el).overflowX !== 'visible')) overflow = true;
		}
	}
	return { overflow, lines };
}

/** 편집기의 preview 메시지 규약. 각 틀은 자기 문서에서 마지막으로 요청한 그림만 표시한다. */
export function studioFrame(box: HTMLElement, source: StudioSource, beat: number, segment: number,
	signal: AbortSignal, report: (result: ScreenMeasure | null) => void) {
	const doc = box.ownerDocument;
	const view = doc.defaultView;
	if (!view) throw new Error('발표자 창이 닫혔습니다.');
	const win = view;
	const frame = element(doc, 'iframe', '');
	const status = element(doc, 'span', 'ns-load');
	const { generation, scenes, themes, sceneMetas } = source;
	frame.title = box.getAttribute('aria-label') ?? '슬라이드';
	frame.inert = true;
	frame.tabIndex = -1;
	box.style.aspectRatio = source.aspect;
	let token = '';
	let seq = 0;
	let active: { file: NoteFile; props: Record<string, string> } | undefined;
	let timer = 0;
	let pending = 0;
	const fail = () => {
		box.dataset.status = 'error';
		status.textContent = '화면을 그리지 못했습니다. 닫고 다시 열어 주세요.';
		report(null);
	};
	const send = (data: object) => {
		win.clearTimeout(timer);
		timer = win.setTimeout(fail, 20_000);
		frame.contentWindow?.postMessage({ generation, seq: ++seq, ...data }, win.location.origin);
	};
	const draw = () => {
		if (pending || !active || !token || signal.aborted) return;
		const deck = { ...active.file, segments: active.file.segments.map(row => {
			const current = { ...row };
			delete current.take;
			delete current.takes;
			return current;
		}) };
		send({ type: 'preview', document: token, load: seq + 1, target: { segment: deck.segments[segment].id, beat },
			input: { deck, scenes, themes, sceneMetas } });
	};
	frame.addEventListener('load', () => {
		token = '';
		send({ type: 'preview-connect' });
	}, { signal });
	win.addEventListener('message', (event) => {
		const m = event.data;
		if (event.origin !== win.location.origin || event.source !== frame.contentWindow ||
			m?.generation !== generation || m.seq !== seq || signal.aborted) return;
		if (m.type === 'preview-ready' && !token && /^[0-9a-f]{32}$/.test(m.document)) {
			token = m.document;
			draw();
			return;
		}
		if (pending || !token || m.document !== token || m.load !== seq || !active) return;
		if (m.type === 'preview-failed') return fail();
		if (m.type !== 'preview-drawn' || m.segment !== active.file.segments[segment].id) return;
		win.clearTimeout(timer);
		try {
			const screen = frame.contentDocument;
			if (!screen) return fail();
			const measure = measureScreen(screen, active.props);
			box.dataset.status = 'ready';
			report(measure);
		} catch { fail(); }
	}, { signal });
	signal.addEventListener('abort', () => { win.clearTimeout(timer); win.clearTimeout(pending); frame.remove(); }, { once: true });
	frame.src = '/g/' + generation + '/player.html';
	box.append(frame, status);
	return (file: NoteFile, props: Record<string, string>, delay = 0) => {
		active = { file, props };
		if (token) win.clearTimeout(timer);
		win.clearTimeout(pending);
		box.dataset.status = box.dataset.status === 'ready' || box.dataset.status === 'updating' ? 'updating' : 'loading';
		status.textContent = '화면을 그리고 있습니다.';
		pending = win.setTimeout(() => { pending = 0; draw(); }, delay);
	};
}
