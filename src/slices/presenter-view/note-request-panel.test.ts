/** 대본 선택부터 요청·복사·답변 반영까지 발표자 창의 조작과 개인 요청의 대상을 확인한다. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NoteDraft, NotePanelApi, NoteRequest } from './note-agent.client.ts';
import { diffText, splitSentences } from './note-request-panel-diff.client.ts';
import { draftStore, type Entry } from './note-request-panel-state.client.ts';
import { mountNoteRequests } from './note-request-panel.client.ts';
import { studioFields } from './note-studio-fields.client.ts';

beforeAll(() => {
	Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});

type Spot = {
	segmentId?: string;
	progress?: number;
	segment: number;
	beat: number;
	notes: string;
	beatNotes: string;
	title: string;
	tag?: string;
};

type Harness = {
	main: HTMLElement;
	box: HTMLElement;
	body: HTMLElement;
	api: NotePanelApi;
	setSpot(next: Partial<Spot>): void;
	setReady(next: boolean): void;
	setError(next: string): void;
	setItems(next: NoteRequest[]): void;
	emit(): void;
	goes: [number, number][];
	rehearses: number[];
	sends: { draft: NoteDraft; edit: NoteRequest | undefined }[];
	changes: { item: NoteRequest; action: Parameters<NotePanelApi['change']>[1] }[];
	cleanup(): void;
};

let activeCleanup: (() => void) | null = null;
const originalClipboard = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
afterEach(() => {
	activeCleanup?.();
	activeCleanup = null;
	document.body.replaceChildren();
	if (originalClipboard) Object.defineProperty(window.navigator, 'clipboard', originalClipboard);
	else Reflect.deleteProperty(window.navigator, 'clipboard');
	vi.restoreAllMocks();
	window.sessionStorage.clear();
});

/** 브라우저의 쓰기 결과와 권한 응답 시점을 제어한다. */
function clipboard(writeText: (text: string) => Promise<void>) {
	Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
}

/** 같은 문단이 반복될 때도 원문에서 고른 위치를 구별할 수 있게 본문을 그린다. */
function renderNotesBody(body: HTMLElement, spot: Spot): void {
	body.replaceChildren();
	const add = (text: string, cls: string) => {
		for (const part of text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)) {
			const p = document.createElement('p');
			p.className = cls;
			p.textContent = part;
			body.append(p);
		}
	};
	if (spot.beatNotes) add(spot.beatNotes, 'ph-presenter-beat-note');
	if (spot.notes) add(spot.notes, 'ph-presenter-note');
	if (!spot.beatNotes && !spot.notes) {
		const p = document.createElement('p');
		p.className = 'ph-presenter-no-notes';
		p.textContent = '이 장면에는 노트가 없습니다';
		body.append(p);
	}
}

/** 장면 이동과 다른 창의 요청 갱신을 발표자 창에 전달한다. */
function setup(overrides: {
	path?: string;
	spot?: Partial<Spot>;
	ready?: boolean;
	error?: string;
	items?: NoteRequest[];
	send?: NotePanelApi['send'];
	change?: NotePanelApi['change'];
	copy?: NotePanelApi['copy'];
} = {}): Harness {
	const main = document.createElement('main');
	main.className = 'ph-presenter';
	const work = document.createElement('div');
	work.className = 'ph-presenter-work';
	const box = document.createElement('section');
	box.className = 'ph-presenter-notes';
	const head = document.createElement('div');
	head.className = 'ph-presenter-head';
	const label = document.createElement('h2');
	label.className = 'ph-presenter-label';
	label.textContent = '노트';
	const sizes = document.createElement('div');
	sizes.className = 'ph-presenter-notes-size';
	const edit = document.createElement('button');
	edit.type = 'button';
	edit.className = 'ph-note-edit';
	edit.textContent = '편집';
	sizes.append(edit);
	head.append(label, sizes);
	const body = document.createElement('div');
	body.className = 'ph-presenter-notes-body';
	box.append(head, body);
	work.append(box);
	main.append(work);
	document.body.append(main);

	let spot: Spot = {
		segment: 1,
		beat: 0,
		notes: '첫 문장입니다. 둘째 문장입니다.',
		beatNotes: '',
		title: '규칙이 무늬를 만든다',
		tag: 'etag-1',
		...overrides.spot
	};
	renderNotesBody(body, spot);

	let isReady = overrides.ready ?? true;
	let errText = overrides.error ?? '';
	let items: NoteRequest[] = overrides.items ? [...overrides.items] : [];
	const listeners = new Set<() => void>();
	const emit = () => { for (const fn of [...listeners]) fn(); };
	const goes: [number, number][] = [];
	const rehearses: number[] = [];
	const sends: { draft: NoteDraft; edit: NoteRequest | undefined }[] = [];
	const changes: { item: NoteRequest; action: Parameters<NotePanelApi['change']>[1] }[] = [];
	let seq = 1;

	const api: NotePanelApi = {
		box,
		...(overrides.path && { path: overrides.path }),
		current: () => ({ ...spot }),
		go: (segment, beat) => { goes.push([segment, beat]); },
		rehearse: (segment) => { rehearses.push(segment); },
		list: () => items,
		subscribe: (fn) => {
			listeners.add(fn);
			return () => { listeners.delete(fn); };
		},
		ready: () => isReady,
		error: () => errText,
		copy: overrides.copy ?? ((item) => `hub request show ${item.id} --deck sample`),
		send: overrides.send ?? (async (draft, editItem) => {
			sends.push({ draft, edit: editItem });
			const id = editItem?.id ?? `req-${seq++}`;
			if (editItem) {
				items = items.map((x) => (x.id === editItem.id ? { ...x, ...draft, revision: x.revision + 1 } : x));
			} else {
				const created: NoteRequest = {
					...draft,
					id,
					revision: 1,
					state: 'pending',
					title: spot.title,
					source: draft.field === 'beatNotes' ? spot.beatNotes : spot.notes,
					props: { title: spot.title },
					stale: false,
					author: '원준',
					tag: draft.tag ?? spot.tag ?? `"${'a'.repeat(64)}"`
				};
				items = [created, ...items];
			}
			emit();
			return id;
		}),
		change: overrides.change ?? (async (item, action) => {
			changes.push({ item, action });
			if (action === 'dismiss') items = items.filter((x) => x.id !== item.id);
			else items = items.map((x) => {
				if (x.id !== item.id) return x;
				if (action === 'delete') return { ...x, state: 'deleted' };
				if (action === 'undo' || action === 'release') return { ...x, state: 'pending' };
				return { ...x, state: 'applied', unconfirmed: false, applied: action === 'recover' ? 'note' : action };
			});
			emit();
		})
	};

	const stop = mountNoteRequests(api);
	activeCleanup = stop;
	return {
		main,
		box,
		body,
		api,
		setSpot: (next) => {
			spot = { ...spot, ...next };
			renderNotesBody(body, spot);
			emit();
		},
		setReady: (next) => {
			isReady = next;
			emit();
		},
		setError: (next) => {
			errText = next;
			emit();
		},
		setItems: (next) => {
			items = [...next];
			emit();
		},
		emit,
		goes,
		rehearses,
		sends,
		changes,
		cleanup: () => {
			stop();
			main.remove();
			activeCleanup = null;
		}
	};
}

/** 필수 조작 요소가 없으면 실패한 선택자를 남긴다. */
const q = <E extends Element = HTMLElement>(selector: string): E => {
	const el = document.querySelector<E>(selector);
	if (!el) throw new Error(`${selector} 없음`);
	return el;
};

/** 현재 열려 있는 작성 또는 수정 화면에서 글을 보내고 대본 복귀를 확인한다. */
async function sendPrompt(text: string) {
	const area = q<HTMLTextAreaElement>('#nr-prompt');
	area.value = text;
	area.dispatchEvent(new Event('input'));
	q('#nr-send').click();
	await Promise.resolve();
	expect(q('#nr-panel').hidden).toBe(true);
}

describe('note-request-panel diff helpers', () => {
	it('문장 경계와 UTF-16 오프셋을 정확히 잰다', () => {
		const text = '첫 문장입니다. 둘째 문장입니다!';
		const spans = splitSentences(text);
		expect(spans).toHaveLength(2);
		expect(text.slice(spans[0]?.start, spans[0]?.end)).toBe('첫 문장입니다.');
		expect(text.slice(spans[1]?.start, spans[1]?.end)).toBe('둘째 문장입니다!');
	});

	it('원본과 수정안의 변경 토큰만 분리한다', () => {
		const { beforeParts, afterParts } = diffText('한 칸은 이웃만 본다.', '한 칸은 전체가 아니라 이웃만 본다.');
		expect(beforeParts.map((p) => p.text).join('')).toBe('한 칸은 이웃만 본다.');
		expect(afterParts.map((p) => p.text).join('')).toBe('한 칸은 전체가 아니라 이웃만 본다.');
		expect(afterParts.some((p) => p.changed && p.text.includes('전체가'))).toBe(true);
	});
});

describe('mountNoteRequests', () => {
	it('준비 전에는 진입 단추를 숨기고, 준비되면 에이전트 요청을 표시하며 data-composing 을 관리한다', () => {
		const h = setup({ ready: false });
		expect(q<HTMLButtonElement>('#nr-open').hidden).toBe(true);
		expect(q<HTMLButtonElement>('#nr-inbox').hidden).toBe(true);
		h.setReady(true);
		expect(q<HTMLButtonElement>('#nr-open').hidden).toBe(false);
		expect(q<HTMLButtonElement>('#nr-open').textContent).toBe('에이전트 요청');
		q<HTMLButtonElement>('#nr-open').click();
		expect(h.box.hasAttribute('data-composing')).toBe(true);
		expect(h.box.inert).toBe(true);
		expect(q<HTMLSelectElement>('#nr-scope').value).toBe('both');
		expect([...q<HTMLSelectElement>('#nr-scope').options].every((o) => !o.disabled)).toBe(true);
		q<HTMLButtonElement>('#nr-close').click();
		expect(h.box.hasAttribute('data-composing')).toBe(false);
		expect(h.box.inert).toBe(false);
		expect(q<HTMLElement>('#nr-panel').hidden).toBe(true);
	});

	it('선택한 텍스트와 문장 선택, 슬라이드 이동 중 초안 고정과 tag 보존을 지킨다', async () => {
		const h = setup({
			spot: {
				segment: 1,
				beat: 1,
				notes: '같은 문단\n\n같은 문단',
				beatNotes: '장면 첫 문장. 장면 둘째 문장.',
				title: '이웃 규칙',
				tag: 'tag-original'
			}
		});
		// 두 번째 중복 문단에서 텍스트 선택
		const notePs = h.body.querySelectorAll('.ph-presenter-note');
		const secondP = notePs[1];
		const textNode = secondP?.firstChild;
		if (!textNode) throw new Error('두 번째 노트 문단 텍스트 없음');
		const range = document.createRange();
		range.setStart(textNode, 3);
		range.setEnd(textNode, 5);
		const sel = document.getSelection();
		sel?.removeAllRanges();
		sel?.addRange(range);

		const open = q<HTMLButtonElement>('#nr-open');
		open.dispatchEvent(new Event('pointerdown'));
		open.click();
		expect(q('#nr-panel mark').textContent).toBe('문단');

		// 선택 해제 후 문장 클릭해도 tag 유지
		q<HTMLButtonElement>('#nr-clear').click();
		expect(document.querySelector('#nr-panel mark')).toBeNull();
		/** 같은 글이어도 선택된 위치 한 곳에만 강조와 눌림 상태가 함께 표시된다. */
		const sentences = (selected: number | null) => {
			const buttons = [...document.querySelectorAll<HTMLButtonElement>('#nr-panel button.nr-sentence')];
			expect(buttons.map((button) => button.textContent)).toEqual(['같은 문단', '같은 문단']);
			for (const [index, button] of buttons.entries()) {
				expect(button.getAttribute('aria-pressed')).toBe(String(index === selected));
				expect(button.querySelector('mark')?.textContent).toBe(index === selected ? '같은 문단' : undefined);
			}
			return buttons;
		};
		sentences(null)[0]?.click();
		sentences(0)[1]?.click();
		sentences(1)[1]?.click();
		sentences(null)[0]?.click();
		sentences(0);

		const area = q<HTMLTextAreaElement>('#nr-prompt');
		area.focus();
		area.value = '질문형으로 바꿔 줘.';
		area.dispatchEvent(new Event('input'));

		// 다른 슬라이드로 이동해도 입력칸을 다시 그리지 않고 초점을 유지한다
		h.setSpot({ segment: 2, beat: 0, notes: '다른 슬라이드 노트', beatNotes: '', title: '다음 장', tag: 'tag-later' });
		expect(q<HTMLTextAreaElement>('#nr-prompt')).toBe(area);
		expect(document.activeElement).toBe(area);
		expect(q<HTMLButtonElement>('#nr-jump').hidden).toBe(false);
		q<HTMLButtonElement>('#nr-jump').click();
		expect(h.goes).toEqual([[1, 1]]);

		// 닫고 다시 열어도 고정된 초안과 원래 tag 가 남는다
		sel?.removeAllRanges();
		q<HTMLButtonElement>('#nr-close').click();
		expect(open.textContent).toBe('에이전트 요청');
		open.click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('');
		q('#nr-close').click();
		h.setSpot({ segment: 1, beat: 1, notes: '같은 문단\n\n같은 문단', tag: 'tag-original' });
		expect(open.textContent).toBe('이어서 요청');
		open.click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('질문형으로 바꿔 줘.');
		sentences(0);
		q<HTMLButtonElement>('#nr-send').click();
		await Promise.resolve();

		expect(h.sends).toHaveLength(1);
		const firstSend = h.sends[0];
		if (!firstSend) throw new Error('전송 기록 없음');
		const sent = firstSend.draft;
		expect(sent).toEqual({
			segment: 1,
			beat: 1,
			field: 'notes',
			start: 0,
			end: 5,
			scope: 'both',
			prompt: '질문형으로 바꿔 줘.',
			tag: 'tag-original'
		});
		expect(Object.keys(sent).sort()).toEqual(['beat', 'end', 'field', 'prompt', 'scope', 'segment', 'start', 'tag']);
	});

	it('IME 조합 중 Esc/Ctrl+Enter 와 발표자 단축키 전파를 막고, 전송 중 중복 클릭과 오류 복구를 처리한다', async () => {
		const deferred = Promise.withResolvers<string>();
		setup({ send: () => deferred.promise });
		const docSpy = vi.fn();
		document.addEventListener('keydown', docSpy);

		q<HTMLButtonElement>('#nr-open').click();
		const area = q<HTMLTextAreaElement>('#nr-prompt');
		area.value = '짧게 줄여 줘';
		area.dispatchEvent(new Event('input'));

		// IME 조합 중 Esc / Ctrl+Enter 무시, 문서 전파 차단
		area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
		area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true }));
		expect(q<HTMLElement>('#nr-panel').hidden).toBe(false);
		expect(docSpy).not.toHaveBeenCalled();

		// 전송 시작 -> 단추 비활성, textarea readOnly
		area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		expect(area.readOnly).toBe(true);
		area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(q<HTMLElement>('#nr-panel').hidden).toBe(false);

		// 실패 시 한국어 오류를 표시하고 입력을 보존한다
		deferred.reject(new Error('서버와 연결하지 못했습니다.'));
		await deferred.promise.catch(() => {});
		await Promise.resolve();
		expect(q('.nr-issue').textContent).toBe('서버와 연결하지 못했습니다.');
		expect(area.value).toBe('짧게 줄여 줘');
		expect(area.readOnly).toBe(false);
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(false);
		document.removeEventListener('keydown', docSpy);
	});

	it('다른 창의 요청이 앞에 있어도 이 창에서 마지막으로 보낸 요청과 수정한 요청을 대본에서 복사한다', async () => {
		const writes: string[] = [];
		clipboard(async (text) => { writes.push(text); });
		const h = setup({ copy: (item) => `${item.id} ${item.revision}판` });
		q('#nr-open').click();
		await sendPrompt('첫 문장을 짧게');
		q('#nr-open').click();
		// 전송 결과를 받는 순간에도 목록 맨 앞에는 같은 내용의 다른 요청이 있을 수 있다.
		const sent = sendPrompt('둘째 문장을 짧게');
		const [second, first] = h.api.list();
		if (!first || !second) throw new Error('대기 요청 없음');
		h.setItems([{ ...second, id: 'other' }, second, first]);
		await sent;
		expect(q('.ph-presenter-notes-size #nr-quick-copy').hidden).toBe(false);
		q('#nr-quick-copy').click();
		await Promise.resolve();
		expect(writes).toEqual(['req-2 1판']);
		expect(q('#nr-panel').hidden).toBe(true);
		expect(h.box.inert).toBe(false);
		q('#nr-inbox').click();
		const row = [...document.querySelectorAll<HTMLButtonElement>('.nr-item')]
			.find((item) => item.textContent.includes('첫 문장을 짧게'));
		row?.click();
		q('#nr-edit').click();
		await sendPrompt('첫 문장을 질문으로');
		expect(q('#nr-quick-copy').hidden).toBe(false);
		expect(q('#nr-quick-copy').getAttribute('aria-label')).toBe('보낼 말 복사');
		q('#nr-quick-copy').click();
		await Promise.resolve();
		expect(writes).toEqual(['req-2 1판', 'req-1 2판']);
		expect(q('#nr-panel').hidden).toBe(true);
		// 다른 창이 같은 요청을 다시 고친 판은 여기서 보낸 것이 아니다.
		h.setItems([{ ...first, revision: 3, prompt: '다시 줄여 줘' }, second]);
		expect(q('#nr-quick-copy').hidden).toBe(true);
	});

	it.each(['stale', 'doing', 'reply', 'deleted'] as const)('보낸 요청이 %s 상태가 되면 다른 대기 요청을 대신 복사하지 않는다', async (state) => {
		const h = setup();
		q('#nr-open').click();
		await sendPrompt('문장을 줄여 줘');
		const [item] = h.api.list();
		if (!item) throw new Error('대기 요청 없음');
		expect(q('#nr-quick-copy').hidden).toBe(false);
		const next: NoteRequest = state === 'stale' ? { ...item, stale: true }
			: { ...item, state, revision: 2, ...(state === 'reply' && { proposal: { note: '요약', reason: '간결하게' } }) };
		h.setItems([{ ...item, id: 'other' }, next]);
		expect(q('#nr-quick-copy').hidden).toBe(true);
		expect(q('#nr-panel').hidden).toBe(true);
	});

	it('빠른 복사가 차단되면 보낸 요청의 상세에서 읽기 전용 대체 칸을 연다', async () => {
		clipboard(async () => { throw new Error('denied'); });
		const h = setup();
		q('#nr-open').click();
		await sendPrompt('도입을 부드럽게');
		expect(h.box.inert).toBe(false);
		q('#nr-quick-copy').click();
		await Promise.resolve();
		expect(q('#nr-panel').dataset.mode).toBe('pending');
		expect(q('.nr-ask').textContent).toBe('도입을 부드럽게');
		const fallback = q<HTMLTextAreaElement>('#nr-panel .nr-copy-fallback');
		expect(fallback.readOnly).toBe(true);
		expect(fallback.value).toBe('hub request show req-1 --deck sample');
	});

	it('복사 권한 거부가 늦게 도착해도 새 요청을 쓰던 화면을 덮지 않는다', async () => {
		const pending = Promise.withResolvers<void>();
		clipboard(() => pending.promise);
		setup();
		q('#nr-open').click();
		await sendPrompt('도입을 부드럽게');
		q('#nr-quick-copy').click();
		q('#nr-open').click();
		const area = q<HTMLTextAreaElement>('#nr-prompt');
		area.value = '마무리를 짧게';
		area.dispatchEvent(new Event('input'));
		pending.reject(new Error('denied'));
		await pending.promise.catch(() => {});
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('마무리를 짧게');
		expect(document.querySelector('.nr-copy-fallback')).toBeNull();
	});

	it('대기 요청에서 요청자 표시, 보낼 말 복사(성공 및 실패 대체칸), 삭제·30초 취소, 순수 초안 수정을 지원한다', async () => {
		const writes: string[] = [];
		clipboard(async (text) => { writes.push(text); });
		const h = setup();
		q('#nr-open').click();
		await sendPrompt('도입을 부드럽게');
		q<HTMLButtonElement>('#nr-inbox').click();
		expect(q('#nr-panel').dataset.mode).toBe('pending');
		expect(q('.nr-author').textContent).toBe('요청자 원준');
		q<HTMLButtonElement>('#nr-copy').click();
		await Promise.resolve();
		expect(writes).toEqual(['hub request show req-1 --deck sample']);
		expect(q('#nr-panel .nr-copy-status').textContent).toContain('복사했습니다');

		// 클립보드 실패 시 읽기 전용 대체 텍스트 칸 제공
		clipboard(async () => { throw new Error('denied'); });
		q<HTMLButtonElement>('#nr-copy').click();
		await Promise.resolve();
		const fallback = q<HTMLTextAreaElement>('#nr-panel .nr-copy-fallback');
		expect(fallback.readOnly).toBe(true);
		expect(fallback.value).toBe('hub request show req-1 --deck sample');

		// 삭제 -> 30초 안내 및 삭제 취소
		q<HTMLButtonElement>('#nr-delete').click();
		await Promise.resolve();
		expect(q('#nr-panel').dataset.mode).toBe('deleted');
		expect(q('#nr-panel').textContent).toContain('30초 안에 되돌릴 수 있습니다.');
		q<HTMLButtonElement>('#nr-undo').click();
		await Promise.resolve();
		expect(q('#nr-panel').dataset.mode).toBe('pending');

		// 요청 수정 -> 순수 NoteDraft + edit 항목 전달
		q<HTMLButtonElement>('#nr-edit').click();
		await sendPrompt('도입을 한 문장으로');
		const lastSend = h.sends.at(-1);
		expect(lastSend?.edit?.id).toBe('req-1');
		expect('id' in (lastSend?.draft ?? {})).toBe(false);
		expect('revision' in (lastSend?.draft ?? {})).toBe(false);
		expect(lastSend?.draft.prompt).toBe('도입을 한 문장으로');
	});

	it('답변 비교에서 여러 화면 필드와 노트 전후 차이를 보여 주고, 화면 반영 뒤 ready=false 여도 연습 단추와 api.error() 를 유지한다', async () => {
		const replyItem: NoteRequest = {
			id: 'r-1',
			revision: 2,
			state: 'reply',
			segment: 2,
			beat: 0,
			field: 'notes',
			start: 0,
			end: 0,
			scope: 'both',
			prompt: '질문으로 바꿔 줘',
			title: '규칙과 무늬',
			source: '각 칸은 이웃만 본다.',
			props: { title: '규칙과 무늬', subtitle: '단순한 법칙', customLead: '옛 도입' },
			proposal: {
				note: '전체 무늬는 누가 정할까요?',
				props: { title: '전체 무늬는 누가 정할까요?', subtitle: '이웃에서 나오는 질서', customLead: '새 도입' },
				reason: '청중이 먼저 예상하게 질문을 앞에 둡니다.'
			},
			stale: false,
			author: '민수',
			tag: 'tag-old'
		};
		const h = setup({
			items: [replyItem],
			change: async (item, action) => {
				h.changes.push({ item, action });
				h.setItems([{ ...item, state: 'applied', applied: action === 'both' ? 'both' : 'note' }]);
				// 화면 반영 뒤 현재 세션은 stale 되어 ready=false 가 되고 오류가 생길 수 있다
				h.setReady(false);
				h.setError('바뀐 화면을 보려면 두 창을 다시 열어 주세요.');
			}
		});
		q<HTMLButtonElement>('#nr-inbox').click();
		expect(q('#nr-panel').dataset.mode).toBe('reply');
		const fields = [...document.querySelectorAll('.nr-diff-field')].map((el) => el.textContent);
		expect(fields).toEqual(['슬라이드 노트', '화면 · 제목', '화면 · 부제', '화면 · customLead']);
		expect(q('.nr-why').textContent).toBe('청중이 먼저 예상하게 질문을 앞에 둡니다.');
		expect(q<HTMLButtonElement>('#nr-note').textContent).toBe('노트만 반영');
		expect(q<HTMLButtonElement>('#nr-screen').textContent).toBe('화면만 반영');
		expect(q<HTMLButtonElement>('#nr-both').textContent).toBe('함께 반영');

		// 함께 반영 -> ready=false 가 되어도 applied 상세, 연습 단추, api.error() 를 유지한다
		q<HTMLButtonElement>('#nr-both').click();
		await Promise.resolve();
		expect(q('#nr-panel').hidden).toBe(false);
		expect(q('#nr-panel').dataset.mode).toBe('applied');
		expect(q('.nr-applied-note').textContent).toBe('노트와 화면 내용을 반영했습니다.');
		expect(q('.nr-issue').textContent).toBe('바뀐 화면을 보려면 두 창을 다시 열어 주세요.');
		const rehearse = q<HTMLButtonElement>('#nr-rehearse');
		expect(rehearse.disabled).toBe(false);
		expect(rehearse.textContent).toBe('이전 슬라이드부터 연습');
		rehearse.click();
		expect(h.rehearses).toEqual([2]);
		expect(h.goes).toEqual([]);
	});

	it('stale 답변은 반영 단추를 숨기고 다시 요청 시 다시 고른 문장과 최신 판을 쓴다', async () => {
		const staleReply: NoteRequest = {
			id: 'r-stale', segmentId: 'original', progress: 0,
			revision: 3,
			state: 'reply',
			segment: 1,
			beat: 0,
			field: 'notes',
			start: 2,
			end: 6,
			scope: 'note',
			prompt: '더 간결하게',
			title: '규칙',
			source: '예전 노트입니다.',
			props: {},
			proposal: { note: '짧은 노트', reason: '간결화' },
			stale: true,
			tag: 'tag-stale'
		};
		const h = setup({
			spot: { segment: 1, beat: 0, segmentId: 'original', progress: 0, notes: '방금 고친 새 노트입니다.', title: '규칙', tag: 'tag-fresh' },
			items: [staleReply]
		});
		q<HTMLButtonElement>('#nr-inbox').click();
		expect(document.querySelector('#nr-note')).toBeNull();
		expect(document.querySelector('#nr-both')).toBeNull();
		expect(document.querySelector('#nr-screen')).toBeNull();
		expect(q('#nr-panel').textContent).toContain('원본이 바뀌었습니다');

		q<HTMLButtonElement>('#nr-again').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('더 간결하게');
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		expect(q('.nr-issue').textContent).toContain('다시 선택');
		q('.nr-sentence').click();
		q('#nr-clear').click();
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		q('.nr-sentence').click();
		q<HTMLButtonElement>('#nr-send').click();
		await Promise.resolve();
		expect(h.sends[0]?.draft).toMatchObject({
			parent: 'r-stale',
			start: 0,
			end: '방금 고친 새 노트입니다.'.length,
			tag: 'tag-fresh'
		});
	});

	it('수동 편집기 열림·전체 보기 열림·정리(teardown)를 안전하게 처리한다', async () => {
		const h = setup();
		q<HTMLButtonElement>('#nr-open').click();
		expect(q<HTMLElement>('#nr-panel').hidden).toBe(false);

		// 전체 보기 열림 -> 패널 inert, 닫히면 box.inert 복구
		h.main.dataset.overview = '';
		await Promise.resolve();
		expect(q<HTMLElement>('#nr-panel').inert).toBe(true);
		delete h.main.dataset.overview;
		await Promise.resolve();
		expect(q<HTMLElement>('#nr-panel').inert).toBe(false);
		expect(h.box.inert).toBe(true);

		// 수동 편집기 열림 -> 패널 자동 닫힘 및 진입 단추 숨김
		h.box.dataset.editing = '';
		await Promise.resolve();
		expect(q<HTMLElement>('#nr-panel').hidden).toBe(true);
		expect(h.box.hasAttribute('data-composing')).toBe(false);
		expect(q<HTMLButtonElement>('#nr-open').hidden).toBe(true);

		// 정리 시 DOM·속성 모두 제거
		h.cleanup();
		expect(document.querySelector('#nr-open')).toBeNull();
		expect(document.querySelector('#nr-inbox')).toBeNull();
		expect(document.querySelector('#nr-quick-copy')).toBeNull();
		expect(document.querySelector('#nr-panel')).toBeNull();
	});

	it('목록 보기, 작업 중 복사, 화면만/노트만 답변 분기, 첫 슬라이드 처음부터 연습을 처리한다', async () => {
		const doingItem: NoteRequest = {
			id: 'd-1',
			revision: 2,
			state: 'doing',
			segment: 0,
			beat: 0,
			field: 'notes',
			start: 0,
			end: 0,
			scope: 'screen',
			prompt: '제목만 다듬어 줘',
			title: '표지',
			source: '표지 노트',
			props: { title: '표지' },
			stale: false,
			author: '지연',
			tag: `"${'b'.repeat(64)}"`
		};
		const screenOnlyReply: NoteRequest = {
			id: 's-1',
			revision: 3,
			state: 'reply',
			segment: 0,
			beat: 0,
			field: 'notes',
			start: 0,
			end: 0,
			scope: 'screen',
			prompt: '제목만 바꿔 줘',
			title: '표지',
			source: '표지 노트',
			props: { title: '옛 제목' },
			proposal: { props: { title: '새 제목' }, reason: '핵심어를 앞세웁니다.' },
			stale: false,
			tag: `"${'b'.repeat(64)}"`
		};
		const h = setup({ items: [doingItem, screenOnlyReply] });
		expect(q<HTMLButtonElement>('#nr-inbox').textContent).toBe('답변 1');
		expect(q<HTMLButtonElement>('#nr-inbox').dataset.ready).toBe('true');

		q<HTMLButtonElement>('#nr-inbox').click();
		expect(q('#nr-panel').dataset.mode).toBe('list');
		const rows = [...document.querySelectorAll<HTMLButtonElement>('.nr-item')];
		expect(rows).toHaveLength(2);
		expect(rows[1]?.textContent).toContain('요청자 지연');

		// 작업 중 항목 상세 -> 보낼 말 복사 가능
		rows[1]?.click();
		expect(q('#nr-panel').dataset.mode).toBe('doing');
		expect(document.querySelector('#nr-copy')).not.toBeNull();

		// 목록 복귀 후 화면만 답변 확인 -> #nr-screen 만 표시
		q<HTMLButtonElement>('#nr-list').click();
		[...document.querySelectorAll<HTMLButtonElement>('.nr-item')][0]?.click();
		expect(document.querySelector('#nr-note')).toBeNull();
		expect(document.querySelector('#nr-both')).toBeNull();
		expect(q<HTMLButtonElement>('#nr-screen').classList.contains('nr-primary')).toBe(true);
		expect(q('#nr-panel').textContent).toContain('노트는 그대로 둡니다.');

		q<HTMLButtonElement>('#nr-screen').click();
		await Promise.resolve();
		expect(q<HTMLButtonElement>('#nr-rehearse').textContent).toBe('처음부터 연습');
		q<HTMLButtonElement>('#nr-rehearse').click();
		expect(h.rehearses).toEqual([0]);
	});
});

/** 같은 자리에서 상태만 바꿔 복구와 후속 요청을 검증한다. */
function answer(overrides: Partial<NoteRequest> = {}): NoteRequest {
	return {
		id: 'answer', revision: 3, state: 'reply', segment: 1, beat: 0, field: 'notes', start: 0, end: 0,
		scope: 'both', prompt: '더 짧게', title: '첫 장', source: '첫 문장입니다. 둘째 문장입니다.', props: {},
		proposal: { note: '한 문장입니다.', reason: '간결하게' }, tag: 'etag-1', stale: false, ...overrides
	};
}

/** 보내지 않고 닫은 글만 다음에 이어 쓸 수 있어야 한다. */
function writeAndClose(text: string) {
	const prompt = q<HTMLTextAreaElement>('#nr-prompt');
	prompt.value = text;
	prompt.dispatchEvent(new Event('input'));
	q('#nr-close').click();
}

describe('발표자 창의 초안 복원', () => {
	const path = '/api/decks/demo';
	const key = 'ph-presenter:note-drafts:' + path;
	const spot = { segmentId: 'tree', progress: 0, tag: '"' + 'a'.repeat(64) + '"' };
	const leave = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

	it('다른 곳에서 덱을 저장해도 열어 복사할 수 있고 새 판에서는 구절을 다시 골라야 보낸다', async () => {
		const h = setup({ path, spot });
		q('#nr-open').click();
		q('.nr-sentence').click();
		const area = q<HTMLTextAreaElement>('#nr-prompt');
		area.value = '더 짧게 써 줘';
		area.dispatchEvent(new Event('input'));
		expect(window.sessionStorage.getItem(key)).toContain(area.value);
		expect(window.sessionStorage.getItem(key)).not.toContain('문장입니다');
		expect(JSON.stringify(window.localStorage)).not.toContain(area.value);
		expect(leave()).toBe(false);
		h.api.deckChanged = () => true;
		h.setReady(false);
		expect(q('.nr-issue').textContent).toContain('덱이 바뀌');
		q('#nr-close').click();
		expect(q('#nr-open').hidden).toBe(false);
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe(area.value);
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		q('#nr-send').click();
		expect(h.sends).toEqual([]);
		h.cleanup();
		const other = setup({ path: '/api/w/aspen/decks/demo', spot });
		expect(q('#nr-open').textContent).toBe('에이전트 요청');
		other.cleanup();
		const reopened = setup({ path, spot: { ...spot, segment: 4, progress: 0.6 } });
		expect(q('#nr-open').textContent).toBe('에이전트 요청');
		reopened.setSpot({ progress: 0, tag: '"' + 'b'.repeat(64) + '"', notes: '긴 새 문장.' });
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe(area.value);
		expect(document.querySelector('#nr-panel mark')).toBeNull();
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		expect(q('.nr-issue').textContent).toContain('다시 선택');
		q('.nr-sentence').click();
		await sendPrompt(area.value);
		expect(reopened.sends[0]?.draft).toMatchObject({ segment: 4, end: '긴 새 문장.'.length });
		expect(window.sessionStorage.getItem(key)).toBeNull();
	});

	it('한 자리에서 쓰던 두 구절을 복원하고 버린 초안만 거둔다', () => {
		const h = setup({ path, spot });
		q('#nr-open').click();
		q('.nr-sentence').click();
		writeAndClose('맨 앞');
		const range = document.createRange();
		const text = q('.ph-presenter-note').firstChild;
		if (!text) throw new Error('노트 없음');
		range.setStart(text, 9);
		range.setEnd(text, 11);
		document.getSelection()?.removeAllRanges();
		document.getSelection()?.addRange(range);
		q('#nr-open').click();
		writeAndClose('그다음');
		h.cleanup();
		setup({ path, spot });
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('그다음');
		expect(q('#nr-panel mark').textContent).toBe('둘째');
		q('#nr-cancel').click();
		expect(window.sessionStorage.getItem(key)).not.toContain('그다음');
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('맨 앞');
		expect(q('#nr-panel mark').textContent).toBe('첫 문장입니다.');
		q('#nr-cancel').click();
		expect(window.sessionStorage.getItem(key)).toBeNull();
	});

	it.each(['edit', 'again'])('같은 요청과 같은 판의 %s에만 이어 쓰고 원문과 답변·작성자는 보관하지 않는다', mode => {
		const item = answer({
			...spot, id: 'f4d0cdf9-b088-4547-967f-308edac6cfc1', author: '비공개 이름',
			state: mode === 'edit' ? 'pending' : 'reply'
		});
		const h = setup({ path, spot, items: [item] });
		q('#nr-inbox').click();
		q('#nr-' + mode).click();
		expect(window.sessionStorage.getItem(key)).toBeNull();
		writeAndClose('고칠 방향');
		const stored = window.sessionStorage.getItem(key);
		expect(stored).toContain('고칠 방향');
		expect(stored).not.toMatch(/비공개 이름|문장입니다|간결하게|첫 장|더 짧게/);
		h.cleanup();
		const next = setup({ path, spot, items: [{ ...item, revision: item.revision + 1 }] });
		q('#nr-inbox').click();
		expect(q('.nr-draft').textContent).toContain('고칠 방향');
		q('.nr-item:not(.nr-draft)').click();
		q('#nr-' + mode).click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).not.toBe('고칠 방향');
		q('#nr-close').click();
		next.setItems([item]);
		next.setReady(false);
		q('#nr-inbox').click();
		q('.nr-draft').click();
		expect(q<HTMLTextAreaElement>('#nr-saved-draft').readOnly).toBe(true);
		expect(document.querySelector('#nr-send')).toBeNull();
		q('#nr-close').click();
		next.setReady(true);
		q('#nr-inbox').click();
		q('#nr-' + mode).click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('고칠 방향');
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(false);
	});

	it.each([{ segmentId: 'new' }, { progress: 0.3 }])('원래 장면을 찾을 수 없을 때 복사와 버리기만 제공한다 %o', async change => {
		const h = setup({ path, spot });
		q('#nr-open').click();
		writeAndClose('사라진 장면에서 쓴 글');
		h.cleanup();
		const next = setup({ path, spot: { ...spot, ...change } });
		next.api.hasStop = (id, progress) => id === next.api.current().segmentId && progress === next.api.current().progress;
		next.emit();
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('');
		q('#nr-close').click();
		expect(q('#nr-inbox').hidden).toBe(false);
		expect(q('#nr-inbox').textContent).toContain('보관한 초안');
		q('#nr-inbox').click();
		q('.nr-draft').click();
		const field = q<HTMLTextAreaElement>('#nr-saved-draft');
		expect(field.readOnly).toBe(true);
		expect(field.value).toBe('사라진 장면에서 쓴 글');
		expect(document.querySelector('#nr-jump, #nr-send')).toBeNull();
		const write = vi.fn(async () => {});
		clipboard(write);
		q('#nr-copy-draft').click();
		await Promise.resolve();
		expect(write).toHaveBeenCalledWith(field.value);
		clipboard(async () => { throw new Error(); });
		q('#nr-copy-draft').click();
		await Promise.resolve();
		expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
		q('#nr-discard-draft').dispatchEvent(new MouseEvent('click', { detail: 1 }));
		expect(q('#nr-inbox').hidden).toBe(true);
		expect(window.sessionStorage.getItem(key)).toBeNull();
		expect(next.sends).toEqual([]);
	});

	it('쓰던 중 요청이 접수되고 목록 읽기가 끊겨도 초안을 보관하고 늦은 복사 오류는 새 입력을 방해하지 않는다', async () => {
		const item = answer({ ...spot, id: 'f4d0cdf9-b088-4547-967f-308edac6cfc1', state: 'pending' });
		const h = setup({ path, spot, items: [item] });
		q('#nr-inbox').click();
		q('#nr-edit').click();
		const area = q<HTMLTextAreaElement>('#nr-prompt');
		area.value = '접수되기 전에 쓴 글';
		area.dispatchEvent(new Event('input'));
		h.setItems([{ ...item, state: 'doing', revision: 4 }]);
		expect(q('#nr-prompt')).toBe(area);
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		q('#nr-close').click();
		h.setItems([]);
		h.setReady(false);
		q('#nr-inbox').click();
		q('.nr-draft').click();
		const write = Promise.withResolvers<void>();
		clipboard(() => write.promise);
		q('#nr-copy-draft').click();
		h.setReady(true);
		h.setItems([item]);
		expect(q<HTMLTextAreaElement>('#nr-saved-draft').value).toBe(area.value);
		q('#nr-close').click();
		q('#nr-open').click();
		write.reject(new Error());
		await write.promise.catch(() => {});
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('');
		expect(document.querySelector('#nr-saved-draft')).toBeNull();
		expect(h.sends).toEqual([]);
	});

	it('손상된 저장값과 원문 밖의 범위를 그대로 받아들이지 않는다', () => {
		const data = { ...spot, prompt: '고칠 방향', scope: 'note', field: 'notes', start: 1, end: 999, needsSelection: false };
		window.sessionStorage.setItem(key, JSON.stringify([data, { ...data, field: 'props' }, { ...data, previous: {} }]));
		setup({ path, spot });
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('고칠 방향');
		expect(q<HTMLButtonElement>('#nr-send').disabled).toBe(true);
		expect(q('.nr-issue').textContent).toContain('다시 선택');
		q('#nr-cancel').click();
		expect(window.sessionStorage.getItem(key)).toBeNull();
	});

	it('탭 저장소가 막혀도 초안을 잃을 때만 이탈을 경고하고 버린 뒤에는 경고하지 않는다', () => {
		vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('저장소 차단'); });
		const h = setup({ path, spot });
		q('#nr-open').click();
		expect(leave()).toBe(false);
		writeAndClose('탭에 남길 글');
		expect(leave()).toBe(true);
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('탭에 남길 글');
		expect(leave()).toBe(true);
		q('#nr-cancel').click();
		expect(leave()).toBe(false);
		q('#nr-open').click();
		writeAndClose('창 닫기');
		h.cleanup();
		expect(leave()).toBe(false);
	});

	it('할당량이 다 차도 마지막 입력을 보관하고 전송을 확인한 뒤 이전 저장값과 경고를 거둔다', async () => {
		setup({ path, spot });
		q('#nr-open').click();
		writeAndClose('짧은 글');
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('할당량 초과'); });
		q('#nr-open').click();
		writeAndClose('길게 고친 마지막 글');
		expect(leave()).toBe(true);
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('길게 고친 마지막 글');
		await sendPrompt('길게 고친 마지막 글');
		expect(window.sessionStorage.getItem(key)).toBeNull();
		expect(leave()).toBe(false);
	});
});

describe('발표자 요청의 대상과 초안', () => {
	it('다른 장의 초안보다 대본에서 직접 고른 구절이 먼저이고 두 장의 입력이 섞이지 않는다', () => {
		const h = setup();
		q('#nr-open').click();
		writeAndClose('둘째 장');
		h.setSpot({ segment: 2, notes: '따로 고른 대목입니다.' });
		const range = document.createRange();
		const text = q('.ph-presenter-note').firstChild;
		if (!text) throw new Error('선택할 노트 문단 텍스트 없음');
		range.setStart(text, 3);
		range.setEnd(text, 5);
		document.getSelection()?.removeAllRanges();
		document.getSelection()?.addRange(range);
		q('#nr-open').click();
		expect(q('#nr-panel mark').textContent).toBe('고른');
		writeAndClose('셋째 장');
		h.setSpot({ segment: 1, notes: '첫 문장입니다. 둘째 문장입니다.' });
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('둘째 장');
		q('#nr-close').click();
		h.setSpot({ segment: 2, notes: '따로 고른 대목입니다.' });
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('셋째 장');
		expect(q('#nr-panel mark').textContent).toBe('고른');
	});

	it.each(['edit', 'again'])('요청별로 닫은 %s 초안을 새 요청과 별개로 보존한다', (mode) => {
		setup({ items: [answer(mode === 'edit' ? { state: 'pending' } : {})] });
		q('#nr-open').click();
		writeAndClose('새 요청');
		q('#nr-inbox').click();
		q('#nr-' + mode).click();
		writeAndClose('기존 요청');
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('새 요청');
		q('#nr-close').click();
		q('#nr-inbox').click();
		q('#nr-' + mode).click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('기존 요청');
	});

	it('같은 번호여도 원래 장이나 멈춤점이 사라진 요청으로 이동하거나 이어 쓰지 않는다', () => {
		const item = answer({ segmentId: 'old', progress: 0, stale: true });
		const h = setup({ spot: { segmentId: 'new', progress: 0 }, items: [item] });
		q('#nr-inbox').click();
		document.querySelector<HTMLButtonElement>('#nr-again')?.click();
		expect(document.querySelector('#nr-prompt')).toBeNull();
		h.setItems([{ ...item, missing: true, segment: 3 }]);
		expect(document.querySelector('#nr-again')).toBeNull();
		expect(document.querySelector('#nr-jump:not([hidden])')).toBeNull();
	});

	it('Shift로 거꾸로 연속 선택하면 사이의 공백까지 한 번에 보낸다', async () => {
		const notes = '처음입니다. 둘째입니다.  셋째입니다.';
		const h = setup({ spot: { notes } });
		q('#nr-open').click();
		q('.nr-sentence:last-child').click();
		q('.nr-sentence:nth-child(2)').dispatchEvent(new MouseEvent('click', { shiftKey: true }));
		expect(document.querySelectorAll('.nr-sentence[aria-pressed=true]')).toHaveLength(2);
		await sendPrompt('끝 두 문장만');
		expect(h.sends[0]?.draft).toMatchObject({ start: notes.indexOf('둘째'), end: notes.length });
	});

	it('화면에 바꿀 수 있는 칸이 없으면 작성 전에 알리고 노트만 보낸다', async () => {
		const h = setup();
		h.api.fields = () => ({});
		q('#nr-open').click();
		expect(q('#nr-panel').textContent).toContain('수정할 수 있는 화면 글이 없습니다');
		expect(q<HTMLOptionElement>('#nr-scope option[value=screen]').disabled).toBe(true);
		await sendPrompt('한 문장');
		expect(h.sends[0]?.draft.scope).toBe('note');
	});

	it('긴 화면 글 목록은 펼쳐 보고 노트만 요청할 때는 숨긴다', () => {
		const h = setup();
		h.api.fields = () => ({ title: '제목', subtitle: '부제', a: '요점 1', b: '요점 2', c: '요점 3' });
		q('#nr-open').click();
		const fields = q<HTMLDetailsElement>('.nr-allowed details');
		expect(fields.open).toBe(false);
		expect(q('.nr-allowed summary').textContent).toBe('수정할 수 있는 화면 글 5개');
		q('.nr-allowed summary').click();
		expect(fields.open).toBe(true);
		expect(fields.textContent).toContain('제목, 부제, 요점 1, 요점 2, 요점 3');
		const scope = q<HTMLSelectElement>('#nr-scope');
		scope.value = 'note';
		scope.dispatchEvent(new Event('change'));
		expect(q('.nr-allowed').hidden).toBe(true);
		scope.value = 'screen';
		scope.dispatchEvent(new Event('change'));
		expect(q('.nr-allowed').hidden).toBe(false);
		expect(fields.open).toBe(true);
	});

	it('화면 목록 항목 이름이 작성과 답변 비교 양쪽에 보인다', () => {
		const h = setup({ items: [answer({ props: { 'points[1]': '전' }, proposal: { props: { 'points[1]': '후' }, reason: '간결하게' } })] });
		h.api.fields = () => ({ 'points[1]': '요점 2' });
		q('#nr-open').click();
		expect(q('#nr-panel').textContent).toContain('요점 2');
		q('#nr-close').click();
		q('#nr-inbox').click();
		expect(q('.nr-diff-field').textContent).toBe('화면 · 요점 2');
	});
});

describe('요청함의 검토와 복구', () => {
	it('원문이 바뀐 요청을 답변 수에서 빼고 현재 장의 답변을 먼저 보여 준다', () => {
		const stale = answer({ id: 'old', stale: true, segmentId: 'old', progress: 0 });
		const h = setup({ items: [stale, answer({ id: 'other', segment: 2 }), answer({ prompt: '지금 장' })] });
		expect(q('#nr-inbox').textContent).toBe('답변 2');
		q('#nr-inbox').click();
		expect(q('.nr-item').textContent).toContain('지금 장');
		h.setItems([stale]);
		expect(q('#nr-inbox').dataset.ready).toBe('false');
		expect(q('.nr-item').textContent).toContain('원문 확인');
	});

	it('화면 저장 직후 쓰기가 막혀도 재반영 없이 확인 기록만 복구한다', async () => {
		const h = setup({ items: [answer()] });
		q('#nr-inbox').click();
		h.setItems([answer({ unconfirmed: true, stale: true })]);
		h.setReady(false);
		expect(q('#nr-inbox').textContent).toContain('반영 확인');
		expect(document.querySelector('#nr-note, #nr-again')).toBeNull();
		q('#nr-recover').click();
		await Promise.resolve();
		expect(q('#nr-panel').dataset.mode).toBe('applied');
	});

	it.each(['question', 'unchanged'] as const)('수정 없이 온 %s 답변에 이어 쓰거나 덱을 그대로 두고 종료한다', async (outcome) => {
		const h = setup({ items: [answer({ proposal: { reason: '한 줄로 충분합니다.', outcome } })] });
		q('#nr-inbox').click();
		expect(q('#nr-panel').textContent).toContain('한 줄로 충분합니다.');
		expect(document.querySelector('#nr-note, #nr-screen, #nr-both, #nr-studio')).toBeNull();
		expect(q('#nr-again').hidden).toBe(false);
		q('#nr-dismiss').click();
		expect(h.api.list()).toHaveLength(1);
		q('#nr-confirm-dismiss').click();
		await Promise.resolve();
		expect(h.api.list()).toHaveLength(0);
		expect(q('#nr-panel').hidden).toBe(true);
	});

	it.each(['release', 'delete'])('작업을 중단하고 %s 뒤 대기로 복귀한다', async (action) => {
		setup({ items: [answer({ state: 'doing' })] });
		q('#nr-inbox').click();
		q('#nr-' + action).click();
		await Promise.resolve();
		if (action === 'delete') {
			q('#nr-undo').click();
			await Promise.resolve();
		}
		expect(q('#nr-panel').dataset.mode).toBe('pending');
		expect(q('#nr-edit').hidden).toBe(false);
	});
});

describe('원문과 선택이 달라지는 동안의 요청', () => {
	it('같은 장에서 새로 고른 구절을 먼저 보내도 그 전에 쓰던 초안이 남는다', async () => {
		const h = setup();
		q('#nr-open').click();
		q('.nr-sentence').click();
		writeAndClose('첫 문장 다듬기');
		const range = document.createRange();
		const text = q('.ph-presenter-note').firstChild;
		if (!text) throw new Error('선택할 노트 문단 텍스트 없음');
		range.setStart(text, 9);
		range.setEnd(text, 11);
		document.getSelection()?.removeAllRanges();
		document.getSelection()?.addRange(range);
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('');
		await sendPrompt('둘째 표현만 바꾸기');
		expect(h.sends[0]?.draft).toMatchObject({ start: 9, end: 11 });
		q('#nr-open').click();
		expect(q<HTMLTextAreaElement>('#nr-prompt').value).toBe('첫 문장 다듬기');
		expect(q('#nr-panel mark').textContent).toBe('첫 문장입니다.');
	});

	it('단추를 누르는 도중 장면이 바뀌면 새 노트에 이전 선택을 적용하지 않는다', () => {
		const h = setup();
		const range = document.createRange();
		range.selectNodeContents(q('.ph-presenter-note'));
		document.getSelection()?.removeAllRanges();
		document.getSelection()?.addRange(range);
		q('#nr-open').dispatchEvent(new Event('pointerdown'));
		h.setSpot({ segment: 2, notes: '전혀 다른 글입니다.' });
		q('#nr-open').click();
		expect(document.querySelector('#nr-panel mark')).toBeNull();
	});

	it('장면 식별값이 없는 옛 답의 원문이 바뀌면 이어 쓰지 않는다', () => {
		setup({ items: [answer({ stale: true })] });
		q('#nr-inbox').click();
		expect(document.querySelector('#nr-again')).toBeNull();
		expect(q('.nr-issue').textContent).toContain('새 요청');
	});

	it('이전 선택이 있던 노트가 비어 있으면 전체로 넓히지 않고 새 요청을 안내한다', () => {
		setup({
			spot: { segmentId: 'a', progress: 0, notes: '' },
			items: [answer({ stale: true, end: 5, segmentId: 'a', progress: 0 })]
		});
		q('#nr-inbox').click();
		q('#nr-again').click();
		expect(q('.nr-issue').textContent).toContain('새 요청');
		expect(document.querySelector('#nr-send:not(:disabled)')).toBeNull();
	});

	it('중단된 요청의 원문이 바뀌면 복사 안내를 거두고 취소를 남긴다', () => {
		const h = setup({ items: [answer({ state: 'doing' })] });
		q('#nr-inbox').click();
		h.setItems([answer({ state: 'doing', stale: true })]);
		expect(document.querySelector('#nr-copy')).toBeNull();
		expect(q('#nr-delete').textContent).toBe('요청 취소');
		expect(q('.nr-issue').textContent).toContain('새 요청');
	});
});

describe('선택한 검토 화면과 요청 상태', () => {
	it('화면 글 원본의 강조만 그리며 수정안 입력과 반영 값은 기호를 포함한 원문을 쓴다', () => {
		const { api } = setup();
		const host = document.createElement('div');
		const proposed = 'Read **these words**.';
		const original = 'Read **<img src=x>** and **one more word**. **Unfinished';
		const read = studioFields(api, answer({
			props: { 'points[0]': original },
			proposal: { props: { 'points[0]': proposed }, reason: '첫 문장 간결하게' }
		}), host, () => {});
		expect([...host.querySelectorAll('.ns-original strong')].map(node => node.textContent)).toEqual(['<img src=x>', 'one more word']);
		expect(host.querySelector('.ns-original img')).toBeNull();
		expect(host.querySelector('.ns-original span')?.textContent).toBe('Read <img src=x> and one more word. **Unfinished');
		expect(host.querySelector('textarea')?.value).toBe(proposed);
		expect(read().accepted.props).toEqual({ 'points[0]': proposed });
	});

	it('일반 발표 주소에서 현재 반영할 수 있는 답변에만 화면 비교를 제공한다', () => {
		const h = setup({ items: [answer()] });
		h.api.path = '/api/decks/demo';
		q('#nr-inbox').click();
		const open = () => document.querySelector<HTMLButtonElement>('#nr-studio');
		expect(open()?.textContent).toBe('화면 비교와 항목 편집');
		expect(open()?.disabled).toBe(false);
		h.setReady(false);
		expect(open()?.disabled).toBe(true);
		h.setReady(true);
		for (const item of [
			answer({ stale: true }), answer({ missing: true }), answer({ unconfirmed: true }),
			answer({ revision: 4, proposal: { outcome: 'question', reason: '어떤 뜻인가요?' } })
		]) {
			h.setItems([item]);
			expect(open()).toBeNull();
		}
	});

	it('덱을 읽을 주소가 없으면 화면 비교를 열 수 없다', () => {
		setup({ items: [answer()] });
		q('#nr-inbox').click();
		expect(document.querySelector('#nr-studio')).toBeNull();
	});

	it('원래 장면으로 이동하면 이동 안내를 거두고 새로 고른 구절만 보낸다', async () => {
		const h = setup({ items: [answer({ stale: true, segmentId: 'a', progress: 0, segment: 3, end: 5 })] });
		q('#nr-inbox').click();
		q('#nr-again').click();
		expect(q('.nr-issue').textContent).toContain('이 장면 보기');
		q('#nr-jump').click();
		h.setSpot({ segment: 3, segmentId: 'a', progress: 0, notes: '새 문장입니다. 다음 문장입니다.' });
		expect(q('.nr-issue').textContent).not.toContain('이 장면 보기');
		q('#nr-again').click();
		q('.nr-sentence:last-child').click();
		await sendPrompt('다음 문장만');
		expect(h.sends.at(-1)?.draft).toMatchObject({ segment: 3, start: '새 문장입니다. '.length, parent: 'answer' });
	});

	it('종료를 확인하는 동안에는 같은 응답을 다시 종료하거나 편집할 수 없다', () => {
		setup({ items: [answer()] });
		q('#nr-inbox').click();
		q('#nr-dismiss').click();
		expect(document.querySelector('#nr-dismiss, #nr-studio, #nr-note')).toBeNull();
		q('#nr-keep').click();
		expect(q('#nr-note').hidden).toBe(false);
	});
});

it('순서가 바뀐 뒤에도 초안은 같은 구간과 멈춤점에만 남고 바뀐 원문에는 옛 선택을 재사용하지 않는다', () => {
	const store = draftStore();
	const entries: Entry[] = [];
	let seed = 123;
	/** 무작위로 위치가 바뀌어도 처음 저장한 구절과 대조할 수 있게 재현한다. */
	const next = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0);
	for (let i = 0; i < 64; i++) {
		const segment = i >> 2;
		const beat = i % 4;
		const spot = { segment, beat, segmentId: 'segment-' + segment, progress: beat / 4, title: '', notes: '12345678', beatNotes: '' };
		const start = next() % 7;
		const draft: NoteDraft = { segment, beat, field: 'notes', start, end: start + 1, prompt: String(i), scope: 'note' };
		store.keep({ spot, draft });
		entries.push({ spot, draft });
	}
	for (const { spot, draft } of entries.toSorted((a, b) => b.draft.start - a.draft.start)) {
		const segment = next() % 16;
		const changed = next() % 3 === 0;
		const result = store.take({
			spot: { ...spot, notes: changed ? '다른 글' : spot.notes, segment },
			draft: { ...draft, segment, prompt: '', start: 0, end: 0 }
		});
		expect(result.draft, 'seed=' + seed).toMatchObject({ segment, prompt: draft.prompt });
		if (changed) {
			expect(result.needsSelection).toBe(true);
			expect(result.draft.end).toBe(0);
		} else expect(result.draft).toMatchObject({ start: draft.start, end: draft.end });
	}
});
