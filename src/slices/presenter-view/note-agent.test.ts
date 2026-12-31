/** 발표자 요청의 브라우저 경계. HTTP 응답과 실제 노트 저장소·편집기를 연결해 저장 본문과 현재 표시를 확인한다. */
import { afterEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { connectNoteAgent, previewNoteChange, type NoteAccepted, type NoteDraft, type NotePanelApi, type NoteRequest } from './note-agent.client.ts';
import { readNoteDraft, readNoteList } from './note-agent.wire.ts';
import { noteStore } from './notes-store.client.ts';
import { createNotes } from './notes.client.ts';
import { FORGETFUL } from './memory.client.ts';

const home = window.location.href;
const dir = '/w/story/decks/forest';
const original = '"' + 'b'.repeat(64) + '"';
const saved = '"' + 'e'.repeat(64) + '"';
const screen = 'a'.repeat(64);
const draft: NoteDraft = {
	segment: 1, beat: 1, field: 'beatNotes', start: 2, end: 4, scope: 'both', prompt: '이모지만 말로 풀어 주세요.'
};
const props = { title: '제목', subtitle: '그대로' };
const reply: NoteRequest = {
	...draft, id: '644f7927-7cec-4e41-b366-c29da2c35b2d', revision: 3, state: 'reply',
	title: props.title, source: '이 🌳 하나', props, stale: false, tag: original,
	proposal: { note: '이 나무 하나', props: { title: '나무' }, reason: '말로 읽을 수 있습니다.' }
};
const row = {
	id: 'tree', beats: [{ at: 0.7, notes: reply.source }, { at: 1 }], notes: '공통 글',
	props: { ...props, list: ['그림'], image: 'media:forest', count: 2 }, takes: [{ notes: '다른 버전' }]
};
const first = { id: 'first', props: {}, notes: '지킴', beats: [{ at: 1 }] };
const other: NoteRequest = {
	...reply, id: '3d245d8d-f3f4-4ae9-8d5e-55b2cb9e6ad2', segment: 0, beat: 0, field: 'notes',
	source: first.notes, start: 0, end: 0, props: {}, proposal: { note: '보존', reason: '간결하게' }
};
const file = { v: 1, id: 'forest', segments: [first, row] satisfies [typeof first, typeof row] };
const ordered = [
	{ segment: 0, beat: 0, notes: '지킴', beatNotes: null, anchor: { id: 'first', progress: 0 } },
	{ segment: 0, beat: 1, notes: '지킴', beatNotes: null, anchor: { id: 'first', progress: 1 } },
	{ segment: 1, beat: 0, notes: row.notes, beatNotes: null, anchor: { id: row.id, progress: 0 } },
	{ segment: 1, beat: 1, notes: row.notes, beatNotes: reply.source, anchor: { id: row.id, progress: 0.7 } }
];

let close = () => {};
afterEach(() => {
	close();
	document.body.replaceChildren();
	window.history.replaceState(null, '', home);
	window.localStorage.clear();
	window.sessionStorage.clear();
	vi.unstubAllGlobals();
});

/** UTF-16 선택과 새 권한을 지닌 값을 섞어 보내는 입력을 한 번에 재현한다. */
it('유효한 모든 문자 경계에서만 선택을 보내며 원문과 답변·작성자는 다시 보내지 않는다', () => {
	let seed = 8329;
	for (let n = 0; n < 80; n++) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		const units = Array.from({ length: 6 }, (_, k) => ['🌳', '가', '\n', '🎇'][(seed >> k) & 3]);
		const source = units.join('');
		const ends = [0];
		for (const unit of units) ends.push(ends[ends.length - 1] + unit.length);
		for (let i = 1; i <= source.length; i++) {
			const value = readNoteDraft({ ...reply, start: 0, end: i, author: '본인' }, source);
			expect(value, 'seed ' + seed).toEqual(ends.includes(i) ? { ...draft, start: 0, end: i } : null);
		}
	}
});

it.each([
	{ missing: true }, { progress: 1.1 }, { unconfirmed: true }, { proposal: { ...reply.proposal, context: {} } },
	{ proposal: { ...reply.proposal, outcome: 'question' } }, { proposal: { ...reply.proposal, context: { before: ' ' } } },
	{ state: 'unknown' }, { id: 'id && echo bad' }, { beat: 0 }, { revision: -1 }, { tag: 'bad' }, { end: 3 },
	{ scope: 'note' }, { scope: 'screen' }, { proposal: { note: '선택 밖의 문구까지 바꿈', reason: '테스트' } },
	{ proposal: { props: { extra: '새 항목' }, reason: '테스트' } },
	{ proposal: { props: { title: 'media:other' }, reason: '테스트' } }
])('잘못된 요청이나 확인한 범위를 벗어나는 응답은 목록에 싣지 않는다 (%j)', (bad) => {
	expect(readNoteList({ items: [{ ...reply, ...bad }] })).toBeNull();
});

/** 실제 브라우저 어댑터가 연결된 덱만 열어 HEAD 이후의 네트워크 경계와 표시 상태를 관찰한다. */
async function open(items: NoteRequest[] = [reply], writable = '1', tag = original, source = file) {
	window.history.replaceState(null, '', dir + '/presenter#presenter&s=' + '1'.repeat(32));
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', title: '숲', canvas: { w: 1280, h: 720 }, stops: ordered,
		frame: dir + '/card', tag, screen
	}), window.location.href);
	if (!(deck instanceof PresenterDeck)) throw new Error('시험 덱을 열지 못했다.');
	const puts: { headers: Headers; body: unknown }[] = [];
	const messages: Record<string, unknown>[] = [];
	const fields: Record<string, string>[] = [{}, { title: '제목', subtitle: '부제' }];
	const remote = {
		items, file: structuredClone(source), tag, lost: false, forbidden: false, invalidAck: false, dropAck: false, linked: true,
		puts, messages, reads: 0, fields, unavailable: new Set<string>(), conflict: false
	};
	const head = Promise.withResolvers<void>();
	const http = async (path: string, init: RequestInit) => {
		const headers = { etag: remote.tag, 'x-deck-writable': writable };
		if (path === dir + '/presenter') return new Response(null, { headers: {
			'x-presenter-tag': remote.tag, 'x-presenter-screen': screen, 'x-presenter-comparison': 'd'.repeat(64)
		} });
		if (path === '/api' + dir) {
			if (init.method === 'HEAD') {
				head.resolve();
				return new Response(null, { headers });
			}
			if (init.method !== 'PUT') return Response.json(remote.file, { headers });
			remote.puts.push({ headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
			remote.file = JSON.parse(String(init.body));
			remote.tag = remote.puts.length === 1 ? saved : '"' + 'c'.repeat(64) + '"';
			return new Response(null, { status: 204, headers: { etag: remote.tag } });
		}
		if (path !== '/api' + dir + '/note-requests') throw new Error('다른 작업 공간');
		if (remote.forbidden) return new Response('Forbidden', { status: 403 });
		if (!init.body) remote.reads++;
		else {
			const body = JSON.parse(String(init.body));
			remote.messages.push(body);
			if (body.action === 'applied' && remote.invalidAck) remote.items = remote.items.map(item =>
				item.id === body.id ? { ...item, stale: true } : { ...item, tag: remote.tag });
			if (body.action === 'applied' && remote.dropAck) throw new Error('연결 끊김');
			if (body.action === 'applied' && !remote.invalidAck) remote.items = remote.items.map(item => item.id === body.id
				? { ...item, tag: remote.tag, state: 'applied', applied: body.applied, revision: body.revision + 1 }
				: { ...item, tag: remote.tag });
			if (body.action === 'send' && remote.conflict) return Response.json({ message: '보관 한도' }, { status: 409 });
			if (body.action === 'send' && remote.unavailable.has(body.id)) {
				return Response.json({ code: 'note-id-unavailable' }, { status: 409 });
			}
			if (body.action === 'send') remote.items = [{
				...reply, ...body.draft, id: body.id, state: 'pending', revision: 1, proposal: undefined
			}];
			if (body.action === 'edit') remote.items = remote.items.map((item) =>
				item.id === body.id ? { ...item, ...body.draft, revision: item.revision + 1 } : item);
			if (remote.lost) {
				remote.lost = false;
				throw new Error('응답 분실');
			}
		}
		return Response.json({ items: remote.items, titles: ['첫 장', props.title], fields: remote.fields });
	};
	vi.stubGlobal('fetch', http);
	const store = noteStore(window, deck);
	if (!store) throw new Error('저장소가 없다.');
	let at = 3;
	const notes = createNotes(document, FORGETFUL, store, () => notes.draw(deck.stops[at]));
	document.body.append(notes.element);
	notes.draw(deck.stops[at]);
	const go: number[] = [];
	const notices: string[] = [];
	let model: NotePanelApi | undefined;
	let blocked = () => {};
	const watch = notes.watchWrite;
	if (!watch) throw new Error('저장 가능 여부를 구독할 수 없다.');
	// 화면 변경을 저장하면 편집기와 발표 판 감시 양쪽에서 쓰기 중단을 알릴 수 있다.
	const watched = { ...notes, watchWrite(listener: (enabled: boolean) => void) {
		blocked = () => listener(false);
		return watch(listener);
	} };
	const agent = connectNoteAgent(window, deck, store, {
		notes: watched, at: () => at, linked: () => remote.linked, go: (to) => go.push(to), canReload: () => false, recording: () => false,
		notice: (text) => notices.push(text)
	}, (api) => { model = api; return () => { model = undefined; }; });
	close = () => { agent.stop(); notes.stop(); };
	await head.promise;
	notes.linked(true);
	if (writable === '1') await vi.waitFor(() => expect(model?.current().title).toBe(props.title));
	return {
		remote, go, notices, blocked: () => blocked(), get api() {
			if (!model) throw new Error('패널이 열리지 않았다.');
			return model;
		},
		jump(next: number) {
			at = next;
			notes.draw(deck.stops[at]);
			agent.draw();
		}
	};
}

it('읽기 전용이거나 문서를 닫은 경우에는 열린 요청을 읽지 않는다', async () => {
	const { remote } = await open([], '0');
	window.dispatchEvent(new Event('focus'));
	expect(remote.reads).toBe(0);
	close();
	window.dispatchEvent(new Event('online'));
	expect(remote.reads).toBe(0);
});

it('새로고침 뒤 쓰기 권한이 없어도 이 탭에서 쓴 초안만 열고 서버 읽기와 전송은 막는다', async () => {
	window.sessionStorage.setItem('ph-presenter:note-drafts:/api' + dir, JSON.stringify([{
		segmentId: 'tree', progress: 0.7, tag: original, field: 'beatNotes', start: 0, end: 0,
		scope: 'note', prompt: '이 창에서 쓴 글', needsSelection: false
	}]));
	const { api, remote } = await open([], '0');
	expect(api.current().segmentId).toBe('tree');
	expect(api.ready()).toBe(false);
	expect(api.list()).toEqual([]);
	await expect(api.send(draft)).rejects.toThrow();
	expect(remote.reads).toBe(0);
	expect(remote.messages).toEqual([]);
});

it('널리 쓰는 영어 글 칸 이름만 짧게 표시하고 사용자 지정 레이블과 제안의 열쇠는 지킨다', async () => {
	const { api, remote } = await open();
	const fields: Record<string, string>[] = [
		{ title: 'Section title', subtitle: '발표 순서', 'points[0]': '첫 질문', 'points[1]': 'Sentence. **bold** marks emphasis 1' },
		{ title: 'Title', subtitle: 'Subtitle', 'points[0]': 'Sentence. **bold** marks emphasis 1',
			'points[1]': 'Sentence 2', 'list[0]': 'Sentence. **bold** marks emphasis 1', caption: 'Title' }
	];
	remote.fields = fields;
	window.dispatchEvent(new Event('focus'));
	await vi.waitFor(() => expect(api.fields?.(1)).toEqual({
		title: '제목', subtitle: '부제', 'points[0]': '요점 1', 'points[1]': '요점 2',
		'list[0]': 'Sentence. **bold** marks emphasis 1', caption: 'Title'
	}));
	expect(api.fields?.(0)).toEqual(fields[0]);
	expect(api.list()[0].proposal?.props).toEqual(reply.proposal?.props);
});

it('접근이 거부되면 마지막 요청의 원문과 답도 지우고 변동을 알린다', async () => {
	const { api, remote } = await open();
	expect(api.list()).toHaveLength(1);
	remote.forbidden = true;
	window.dispatchEvent(new Event('focus'));
	await vi.waitFor(() => expect(api.list()).toHaveLength(0));
	expect(api.ready()).toBe(false);
});

it('덱 저장 후 요청에 반영 기록이 돌아오지 않으면 성공으로 알리지 않는다', async () => {
	const { api, remote } = await open();
	remote.invalidAck = true;
	await expect(api.change(api.list()[0], 'note')).rejects.toThrow(/덱은 저장/);
	expect(remote.puts).toHaveLength(1);
	expect(api.current().beatNotes).toBe('이 나무 하나');
});

it('전송 응답을 잃어도 같은 요청 번호를 쓰고 고정한 장면을 현재 장면으로 바꾸지 않는다', async () => {
	const { api, remote, jump } = await open([]);
	const current = api.current();
	if (!current.tag) throw new Error('원문 판이 없다.');
	jump(0);
	remote.lost = true;
	await expect(api.send({ ...draft, tag: current.tag })).rejects.toThrow(/연결/);
	const id = await api.send(draft);
	expect(id).toBe(api.list()[0].id);
	const [posted, retry] = remote.messages;
	expect(posted).toEqual({ action: 'send', id: api.list()[0].id, draft, tag: original });
	expect(retry).toEqual(posted);
	const handoff = api.copy(api.list()[0]);
	expect(handoff).toContain('실험 story');
	expect(handoff).toContain('hub request show ' + posted.id + ' --deck forest --notes --json');
	expect(handoff).toContain('hub request wait --notes --take --deck forest --id ' + posted.id);
	expect(handoff).not.toContain(draft.prompt);
	expect(api.current().segment).toBe(0);
});

it.each([true, false])('응답을 잃고 새로 열면 같은 요청 번호로 확인한다 (서버에 보관됨: %j)', async (received) => {
	const first = await open([]);
	first.remote.lost = true;
	await expect(first.api.send(draft)).rejects.toThrow(/연결/);
	const [posted] = first.remote.messages;
	const key = 'ph-presenter:note-send:/api' + dir;
	expect(window.sessionStorage.getItem(key)).toMatch(new RegExp('^[a-f0-9]{64}:' + posted.id + '$'));
	expect(JSON.stringify(window.sessionStorage)).not.toContain(draft.prompt);
	expect(JSON.stringify(window.sessionStorage)).not.toContain(reply.source);
	close();
	const again = await open(received ? first.remote.items : []);
	await expect(again.api.send(draft)).resolves.toBe(posted.id);
	expect(again.remote.messages).toEqual(received ? [] : [posted]);
	expect(window.sessionStorage.getItem(key)).toBeNull();
	const newId = await again.api.send(draft);
	expect(newId).not.toBe(posted.id);
});

it.each(['삭제됨', '다른 창에서 삭제', '만료'])('응답을 잃은 요청이 %s 상태면 직접 재전송할 때만 한 번 새 번호를 쓴다', async (state) => {
	const first = await open([]);
	first.remote.lost = true;
	await expect(first.api.send(draft)).rejects.toThrow(/연결/);
	const [sent] = first.remote.items;
	const deleted: NoteRequest = { ...sent, state: 'deleted', revision: 2 };
	close();
	const again = await open(state === '만료' ? [] : [state === '삭제됨' ? deleted : sent]);
	if (state === '다른 창에서 삭제') again.remote.items = [deleted];
	again.remote.unavailable.add(sent.id);
	expect(again.remote.messages).toEqual([]);
	again.remote.lost = true;
	await expect(again.api.send(draft)).rejects.toThrow(/연결/);
	const replacement = again.remote.items[0];
	expect(replacement.id).not.toBe(sent.id);
	expect(again.remote.messages.map(body => body.id)).toEqual(state === '만료' ? [sent.id, replacement.id] : [replacement.id]);
	close();
	const confirmed = await open([replacement]);
	await expect(confirmed.api.send(draft)).resolves.toBe(replacement.id);
	expect(confirmed.remote.messages).toEqual([]);
});

it('일반 충돌은 번호를 바꾸거나 자동 재전송하지 않는다', async () => {
	const { api, remote } = await open([]);
	remote.conflict = true;
	await expect(api.send(draft)).rejects.toThrow('보관 한도');
	expect(remote.messages).toHaveLength(1);
	remote.conflict = false;
	await expect(api.send(draft)).resolves.toBe(remote.messages[0].id);
	expect(remote.messages[1]).toEqual(remote.messages[0]);
});

it.each([
	{ next: { ...draft, prompt: '새 문구' }, tag: original },
	{ next: { ...draft, scope: 'note' as const }, tag: original },
	{ next: { ...draft, start: 0, end: 0 }, tag: original },
	{ next: draft, tag: saved }
])('새로 연 창의 다른 요청이나 덱 판에는 새 요청 번호를 쓴다 (%j)', async ({ next, tag }) => {
	const first = await open([]);
	first.remote.lost = true;
	await expect(first.api.send(draft)).rejects.toThrow(/연결/);
	close();
	const again = await open([], '1', tag);
	const id = await again.api.send(next);
	expect(id).not.toBe(first.remote.messages[0].id);
	expect(again.remote.messages).toEqual([{ action: 'send', id, draft: next, tag }]);
});

it('저장소를 쓸 수 없어도 열린 창에서는 같은 요청 번호를 다시 쓴다', async () => {
	const write = Storage.prototype.setItem;
	const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
		if (key.startsWith('ph-presenter:note-send:')) throw new DOMException('저장소를 쓸 수 없습니다.', 'SecurityError');
		write.call(this, key, value);
	});
	try {
		const { api, remote } = await open([]);
		remote.lost = true;
		await expect(api.send(draft)).rejects.toThrow(/연결/);
		await expect(api.send(draft)).resolves.toBe(remote.messages[0].id);
		expect(remote.messages[1]).toEqual(remote.messages[0]);
	} finally {
		blocked.mockRestore();
	}
});

it('후속 요청을 수정할 때 처음 요청과 선택 부분과 판을 고정하고 범위와 문구만 바꾼다', async () => {
	const parent = '1c73cba9-6061-42b0-a3ee-5f9401ce5b5d';
	const pending: NoteRequest = {
		...draft, parent, state: 'pending', revision: 1, id: reply.id, tag: original,
		source: reply.source, props, title: props.title, stale: false
	};
	const { api, remote, jump } = await open([pending]);
	const edit = api.list()[0];
	const revised: NoteDraft = { ...draft, parent, scope: 'note', prompt: '나무 이름은 빼 주세요.' };
	jump(0);
	const altered: NoteDraft[] = [
		{ ...revised, start: 0 }, { ...revised, field: 'notes' },
		{ ...revised, parent: reply.id }, { ...revised, tag: saved }
	];
	for (const invalid of altered) {
		await expect(api.send(invalid, edit)).rejects.toThrow(/원문/);
	}
	await expect(api.send(revised, edit)).resolves.toBe(edit.id);
	expect(remote.messages).toEqual([{ action: 'edit', revision: 1, id: reply.id, tag: original, draft: revised }]);
	expect(api.list()[0]).toEqual({ ...pending, ...revised, revision: 2 });
});

it.each(['note', 'screen', 'both'] as const)('%s 승인 시에만 해당 칸을 한 번 저장하고 새 판으로 확인한다', async (choice) => {
	const { api, go, remote, notices } = await open();
	remote.lost = true;
	await api.change(api.list()[0], choice);
	expect(remote.puts).toHaveLength(1);
	const { headers, body } = remote.puts[0];
	expect(headers.get('if-match')).toBe(original);
	const next = structuredClone(file);
	if (choice !== 'screen') next.segments[1].beats[0].notes = '이 나무 하나';
	if (choice !== 'note') next.segments[1].props.title = '나무';
	expect(body).toEqual(next);
	expect(remote.messages.at(-1)).toEqual({ action: 'applied', id: reply.id, revision: 3, applied: choice, tag: saved });
	expect(api.list()[0].state).toBe('applied');
	expect(api.current().beatNotes).toBe(choice === 'screen' ? reply.source : '이 나무 하나');
	expect(go).toEqual([]);
	api.rehearse(1);
	if (choice === 'note') {
		expect(go).toEqual([1]);
		expect(api.current().tag).toBe(saved);
		await expect(api.send({ ...draft, tag: original })).rejects.toThrow(/원문/);
	} else {
		expect(api.ready()).toBe(false);
		await vi.waitFor(() => expect(notices.at(-1)).toContain('새로고침'));
		expect(go).toEqual([]);
	}
});

it.each(['원문', '태그', '답변', '제목', '멈춤점'])('%s 변경 시 덱을 쓰거나 반영을 확인하지 않는다', async (change) => {
	const { api, remote } = await open();
	if (change === '태그') remote.tag = saved;
	if (change === '원문') remote.file.segments[1].beats[0].notes = '다른 말';
	if (change === '제목') remote.file.segments[1].props.title = '다른 제목';
	if (change === '멈춤점') remote.file.segments[1].beats[0].at = 0.8;
	if (change === '답변') remote.items = [{ ...reply, proposal: { reason: '새 답', note: '이 잎 하나', props: { title: '잎' } } }];
	await expect(api.change(api.list()[0], 'both')).rejects.toThrow();
	expect(remote.puts).toHaveLength(0);
	expect(remote.messages).toHaveLength(0);
});

it('확인 뒤 패널에서 바뀐 제안은 최신 판과 같은 번호여도 쓰지 않는다', async () => {
	const { api, remote } = await open();
	const shown = api.list()[0];
	if (!shown.proposal) throw new Error('답변이 없다.');
	shown.proposal.note = '이 잎 하나';
	await expect(api.change(shown, 'note')).rejects.toThrow(/원문/);
	expect(remote.puts).toHaveLength(0);
});

it('고정된 구간과 진행도를 대조하고 같은 번호여도 다른 장이나 멈춤점에는 쓰지 않는다', async () => {
	const { api, remote } = await open([{ ...reply, segmentId: 'tree', progress: 0.8 }]);
	expect(api.current()).toMatchObject({ segmentId: 'tree', progress: 0.7, tag: original });
	expect(api.path).toBe('/api' + dir);
	expect(api.list()[0].missing).toBe(true);
	expect(api.fields?.(1)).toEqual(remote.fields[1]);
	await expect(api.change(api.list()[0], 'note')).rejects.toThrow();
	await expect(api.send({ ...draft, parent: reply.id })).rejects.toThrow();
	expect(remote.puts).toHaveLength(0);
	expect(remote.messages).toHaveLength(0);
});

it('이전 선택을 후속 요청에서 전체로 넓히지 않는다', async () => {
	const { api, remote } = await open([{ ...reply, stale: true, segmentId: 'tree', progress: 0.7 }]);
	await expect(api.send({ ...draft, parent: reply.id, start: 0, end: 0 })).rejects.toThrow();
	expect(remote.messages).toEqual([]);
	await expect(api.send({ ...draft, parent: reply.id, start: 1, end: 4 })).resolves.toBeTruthy();
});

it('질문·변경 없는 답은 종료할 수 있고 작업 중 요청은 회수하되, 셋 모두 덱을 쓰지 않는다', async () => {
	for (const outcome of ['question', 'unchanged'] as const) {
		const proposal = { outcome, reason: '확인', context: { before: '도입', after: '결론' } };
		const { api, remote } = await open([{ ...reply, proposal }]);
		await expect(api.change(api.list()[0], 'note')).rejects.toThrow();
		await api.change(api.list()[0], 'dismiss');
		expect(remote.messages).toEqual([{ action: 'dismiss', id: reply.id, revision: 3 }]);
		expect(remote.puts).toHaveLength(0);
		close();
	}
	const doing: NoteRequest = { ...reply, state: 'doing' };
	delete doing.proposal;
	const { api, remote } = await open([doing]);
	await api.change(api.list()[0], 'release');
	expect(remote.messages).toEqual([{ action: 'release', id: reply.id, revision: 3 }]);
	expect(remote.puts).toHaveLength(0);
});

it('목록 한 줄과 자유 배치 글 상자를 바꿔도 다른 칸·매체·원본은 유지한다', () => {
	const item = { ...reply, segmentId: row.id, progress: 0.7, props: { 'points[1]': '둘', 'boxes[0].text': '글' },
		proposal: { props: { 'points[1]': '바꿈', 'boxes[0].text': '수정' }, reason: '읽기 쉽게' } };
	const box = { kind: 'text', x: 2, text: '글' };
	const image = { kind: 'image', src: 'media:forest', text: '그림' };
	const props = { points: ['하나', '둘'], boxes: [box, image] };
	const raw = { ...file, segments: [first, { ...row, scene: 'free-layout', props }] };
	const before = structuredClone(raw);
	expect(previewNoteChange(raw, item, 'screen')?.segments[1].props).toEqual({
		points: ['하나', '바꿈'], boxes: [{ ...box, text: '수정' }, image]
	});
	expect(previewNoteChange(raw, item, 'screen', { props: { 'points[1]': '고침' } })?.segments[1].props)
		.toEqual({ ...props, points: ['하나', '고침'] });
	for (const key of ['boxes[1].text', 'points[99]', 'points[01]', 'boxes[0].x', '__proto__[0]', 'boxes[0].constructor']) {
		const invalid = { ...item, props: { [key]: '그림' }, proposal: { reason: '바꿈', props: { [key]: '잘못' } } };
		expect(previewNoteChange(raw, invalid, 'screen'), key).toBeNull();
	}
	expect(raw).toEqual(before);
});

it('직접 다듬어도 선택한 노트와 제안된 화면 칸만 미리 보고 그 값 그대로 저장한다', async () => {
	const { api, remote } = await open([{ ...reply, segmentId: 'tree', progress: 0.7 }]);
	const item = api.list()[0];
	const invalid: NoteAccepted[] = [
		{ note: '선택 밖' }, { note: reply.source }, { props: { subtitle: '여백' } },
		{ props: { title: 'media:tree' } }, { props: { title: props.title } }, { note: '이 🌳 하나', props: { title: '숲' } }
	];
	for (const accepted of invalid) {
		await expect(api.change(item, accepted.note ? 'note' : 'screen', accepted)).rejects.toThrow();
	}
	expect(remote.puts).toHaveLength(0);
	const accepted = { note: '이 초록 나무 하나', props: { title: '초록' } };
	const preview = previewNoteChange(remote.file, item, 'both', accepted);
	await api.change(item, 'both', accepted);
	expect(remote.puts).toHaveLength(1);
	expect(remote.puts[0].body).toEqual(preview);
	expect(remote.messages[0]).toMatchObject({ action: 'applied', applied: 'both', accepted, tag: saved });
});

it.each(['note', 'screen'] as const)('반영 확인을 잃은 %s 저장은 직접 복구할 때 확인만 한 번 더 보낸다', async (choice) => {
	const { api, remote } = await open();
	remote.invalidAck = true;
	await expect(api.change(api.list()[0], choice)).rejects.toThrow(/덱은 저장/);
	expect(api.list()[0].unconfirmed).toBe(true);
	await expect(api.change(api.list()[0], choice)).rejects.toThrow();
	remote.invalidAck = false;
	await api.change(api.list()[0], 'recover');
	expect(remote.puts).toHaveLength(1);
	expect(remote.messages).toEqual([remote.messages[0], remote.messages[0]]);
	expect(api.list()[0].state).toBe('applied');
});

it('다듬은 답의 저장 확인이 끊기면 같은 탭을 새로고침한 뒤 본문을 남기지 않고 저장한 판의 확인만 자동으로 복구한다', async () => {
	const { api, remote } = await open();
	remote.invalidAck = true;
	const accepted = { note: '이 초록 나무 하나', props: { title: '가을 숲' } };
	await expect(api.change(api.list()[0], 'both', accepted)).rejects.toThrow(/덱은 저장/);
	const storage = JSON.stringify([window.localStorage, window.sessionStorage]);
	for (const text of [accepted.note, accepted.props.title, reply.prompt, reply.source]) expect(storage).not.toContain(text);
	close();
	const next = await open([{ ...reply, stale: true }], '1', saved, remote.file);
	await vi.waitFor(() => expect(next.api.list()[0].state).toBe('applied'));
	expect(next.remote.puts).toEqual([]);
	expect(next.remote.messages).toEqual([remote.messages[0]]);
	expect(next.remote.messages[0].accepted).toEqual(accepted);
});

it('먼저 다른 장을 고친 뒤 남아 있는 원안은 새 덱 판으로 한 번만 쓴다', async () => {
	const { api, remote } = await open([other, reply]);
	await api.change(api.list()[0], 'note');
	await api.change(api.list()[1], 'note', { note: '이 나무 하나' });
	expect(remote.puts.map(put => put.headers.get('if-match'))).toEqual([original, saved]);
	expect(remote.file.segments[0].notes).toBe('보존');
	expect(remote.file.segments[1].beats[0].notes).toBe('이 나무 하나');
	expect(remote.messages[1]).not.toHaveProperty('accepted');
});

it('화면 저장 뒤 두 번의 확인 모두 끊겨도 재접속하면 동일한 확인만 이어간다', async () => {
	const { api, remote } = await open();
	remote.dropAck = true;
	const displayed: NoteRequest[] = [];
	const stop = api.subscribe(() => { displayed.push(api.list()[0]); });
	await expect(api.change(api.list()[0], 'screen')).rejects.toThrow(/덱은 저장/);
	expect(api.list()[0].unconfirmed).toBe(true);
	expect(remote.messages).toHaveLength(2);
	expect(displayed.some(item => !item.unconfirmed)).toBe(true);
	remote.dropAck = false;
	window.dispatchEvent(new Event('online'));
	await vi.waitFor(() => expect(api.list()[0].state).toBe('applied'));
	expect(remote.puts).toHaveLength(1);
	expect(remote.messages).toEqual(Array(3).fill(remote.messages[0]));
	stop();
});

it('재접속 때 덱의 판이 다시 바뀌었으면 이전 요청을 재확인하지 않는다', async () => {
	const { api, remote } = await open();
	remote.dropAck = true;
	await expect(api.change(api.list()[0], 'note')).rejects.toThrow(/덱은 저장/);
	close();
	const next = await open([{ ...reply, stale: true }], '1', '"' + 'f'.repeat(64) + '"', remote.file);
	expect(next.api.list()[0].unconfirmed).toBeUndefined();
	expect(next.remote.messages).toEqual([]);
	expect(next.remote.puts).toEqual([]);
});

it('허용한 목록의 한 줄은 길이와 다른 줄을 유지하며 저장하고 원문 대조에도 같은 주소를 쓴다', async () => {
	const request = { ...reply, props: { 'list[0]': '그림' }, proposal: { reason: '구체화', props: { 'list[0]': '숲 사진' } } };
	const { api, remote } = await open([request]);
	remote.file.segments[1].props.list = ['이미 고침'];
	await expect(api.change(api.list()[0], 'screen')).rejects.toThrow();
	expect(remote.puts).toHaveLength(0);
	remote.file.segments[1].props.list = ['그림'];
	await api.change(api.list()[0], 'screen');
	expect(remote.file.segments[1].props).toEqual({ ...row.props, list: ['숲 사진'] });
});

it('앞선 저장 확인이 끊겼다가 다음 승인을 하면 앞선 판부터 확인하고 새 판을 쓴다', async () => {
	const { api, remote } = await open([other, reply]);
	remote.invalidAck = true;
	await expect(api.change(api.list()[0], 'note')).rejects.toThrow(/덱은 저장/);
	remote.invalidAck = false;
	await api.change(api.list()[1], 'note');
	expect(api.list().map(item => item.state)).toEqual(['applied', 'applied']);
	expect(remote.puts.map(put => put.headers.get('if-match'))).toEqual([original, saved]);
});

it('화면 글이 없는 장에서 화면만 요청하면 전송 전에 이유를 알린다', async () => {
	const { api, remote } = await open();
	await expect(api.send({ ...draft, field: 'notes', beat: 0, segment: 0, scope: 'screen', start: 0, end: 0 })).rejects.toThrow(/화면/);
	expect(remote.messages).toHaveLength(0);
});

it('임의의 글 목록에서 고른 한 줄만 바꾸고 나머지와 제안 원본은 그대로 둔다', () => {
	let seed = 45039;
	for (let n = 1; n <= 64; n++) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		const at = seed % n;
		const points = Array.from({ length: n }, (_, i) => '요점 ' + i);
		const key = 'points[' + at + ']';
		const item = { ...reply, props: { [key]: points[at] }, proposal: { props: { [key]: '고침' }, reason: '구체화' } };
		const raw = { ...file, segments: [first, { ...row, props: { points } }] };
		const result = previewNoteChange(raw, item, 'screen');
		expect(result?.segments[1].props, 'seed ' + seed).toEqual({ points: points.with(at, '고침') });
		expect(points[at], 'seed ' + seed).toBe('요점 ' + at);
	}
});

it('직접 고친 문구를 담은 확인이 UTF-8 한도를 넘으면 덱 저장 전에 막는다', async () => {
	const { api, remote } = await open();
	const accepted = { note: '이 ' + '나'.repeat(22_000) + ' 하나' };
	await expect(api.change(api.list()[0], 'note', accepted)).rejects.toThrow(/한도/);
	expect(remote.puts).toHaveLength(0);
	expect(remote.messages).toHaveLength(0);
});

it.each(['주기 확인', '직접 확인'])('화면 저장으로 편집이 막힌 뒤에도 %s은 직접 다듬은 확인만 그대로 반복한다', async (how) => {
	const request = {
		...reply, props: { ...props, 'list[0]': '그림' },
		proposal: { note: '이 나무 하나', props: { title: '나무', 'list[0]': '사진' }, reason: '구체화' }
	};
	const { api, remote, blocked } = await open([request]);
	const accepted = { props: { 'list[0]': '숲 사진' } };
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		remote.dropAck = true;
		await expect(api.change(api.list()[0], 'screen', accepted)).rejects.toThrow(/덱은 저장/);
		expect(remote.messages).toHaveLength(2);
		remote.linked = false;
		blocked();
		blocked();
		remote.dropAck = false;
		expect(api.ready()).toBe(false);
		await expect(api.send(draft)).rejects.toThrow();
		await expect(api.change(api.list()[0], 'screen', accepted)).rejects.toThrow();
		if (how === '주기 확인') await vi.advanceTimersByTimeAsync(5500);
		else await api.change(api.list()[0], 'recover');
		expect(api.list()[0].state).toBe('applied');
		expect(api.ready()).toBe(false);
		await vi.advanceTimersByTimeAsync(35_000);
		expect(remote.puts).toHaveLength(1);
		expect(remote.messages).toEqual(Array(3).fill({
			action: 'applied', id: request.id, revision: request.revision, applied: 'screen', tag: saved, accepted
		}));
	} finally {
		vi.useRealTimers();
	}
});

it('답변 미리보기는 발표 번호가 달라도 같은 구간과 멈춤점만 고친다', () => {
	const excluded = { ...first, id: 'hidden', skip: true };
	const source = { ...file, segments: [first, excluded, row] };
	const result = previewNoteChange(source, { ...reply, segmentId: row.id, progress: 0.7 }, 'both');
	expect(result?.segments[1]).toEqual(excluded);
	expect(result?.segments[2]).toMatchObject({ id: row.id, props: { title: '나무' }, beats: [{ at: 0.7, notes: '이 나무 하나' }, { at: 1 }] });
});
