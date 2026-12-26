/** 참고의 상세에서 묶음에 넣고 빼고, 새 묶음을 만든다. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, settle, showLibrary } from './library-screen-harness.svelte.ts';

const { showResult, showFailure } = vi.hoisted(() => ({ showResult: vi.fn(), showFailure: vi.fn() }));
vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure, clearFailure: () => {} }));
beforeEach(() => { showResult.mockReset(); showFailure.mockReset(); });

const deck: LibraryItemJson = {
	...fields, id: 'deck-day', kind: 'deck', title: '낮 발표', media: [media(1), media(2)], detail: { pages: [{ image: media(1) }, { image: media(2) }] }
};
const site: LibraryItemJson = { ...fields, id: 'site-day', kind: 'site', title: '첫 화면', media: [media(3)], detail: { captures: [media(3)] } };
type Member = { item: string; piece?: string; note?: string };
type Edit = { name?: string; add?: Member; remove?: Member; at?: number };
type Stored = { name: string; members: Member[] };

/** 묶음 파일을 태그로 지키는 허브. 저장은 open 이 풀린 뒤에 한다. before 는 저장 하나가 닿기 직전에 한 번 불러, 이웃 탭이나 끊긴 응답을 흉내 낸다. */
function files(sets: Record<string, Stored>, writable = true) {
	const stored = new Map(Object.entries(sets));
	const sent: string[] = [];
	const tag = (id: string) => '"' + encodeURIComponent(JSON.stringify(stored.get(id))) + '"';
	const moment: { open: Promise<void>; before: (() => 'answer lost' | 'refused' | void) | undefined } = { open: Promise.resolve(), before: undefined };
	/** 저장 한 번. 묶음 파일의 태그가 맞을 때만 고친다. */
	function save(id: string, init: RequestInit) {
		const event = moment.before?.();
		moment.before = undefined;
		if (event === 'refused') return Response.json({ message: '참고 자료를 확인해 주세요.' }, { status: 422 });
		const headers = new Headers(init.headers);
		const fresh = init.method === 'POST' ? headers.get('if-none-match') === '*' && !stored.has(id) : headers.get('if-match') === tag(id);
		if (!fresh) return Response.json({ message: '바뀌었습니다.' }, { status: 412 });
		const { name = '', add, remove, at = Infinity }: Edit = JSON.parse(String(init.body));
		sent.push(id + ' ' + init.body);
		const set = stored.get(id) ?? { name, members: [] };
		stored.set(id, { ...set, members: remove ? set.members.toSpliced(at, 1) : add ? set.members.toSpliced(at, 0, add) : set.members });
		if (event === 'answer lost') throw new TypeError('연결 끊김');
		return init.method === 'POST' ? new Response('{}', { status: 201 }) : new Response(null, { status: 204 });
	}

	return Object.assign(moment, {
		stored, sent,
		reply(url: string, init?: RequestInit): Response | Promise<Response> | undefined {
			if (init?.method) return moment.open.then(() => save(url.split('/sets/')[1], init));
			if (url === '/api/library') {
				return Response.json({
					items: [deck, site], reasons: { v: 1, like: ['여백'], dislike: ['가독성'] }, statements: [], statementTags: [], writable,
					sets: [...stored].map(([id, set]) => ({ id, about: [], ...set }))
				});
			}
			const id = url.split('/sets/')[1];
			if (!id) return;
			return stored.has(id) ? Response.json({ id, about: [], ...stored.get(id) }, { headers: { etag: tag(id) } }) :
				Response.json({ message: '없습니다.' }, { status: 404 });
		}
	});
}

async function show(hub: ReturnType<typeof files>, query: string) {
	const screen = await showLibrary([deck, site], query, hub.reply);
	const box = () => part(screen.target, '[data-grouping]');
	return {
		...screen, box, rows: () => [...box().querySelectorAll('li')].map((row) => row.textContent.trim().replace(/\s+/g, ' ')),
		async pick(value: string) {
			const select = part<HTMLSelectElement>(box(), 'select');
			select.value = value;
			select.dispatchEvent(new Event('change', { bubbles: true }));
			await settle();
		},
		async type(name: string) {
			const input = part<HTMLInputElement>(box(), 'input');
			input.value = name;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			await settle();
		},
		/** 저장과 다시 읽기는 여러 차례의 응답을 거친다. 끝낸 일이 목록에서 빠지거나 상세가 닫힐 때까지 돌린다. */
		async done() {
			const running = () => screen.target.querySelector('[data-grouping] [role=status]');
			for (let turn = 0; turn < 100 && running(); turn++) await settle();
			expect(running()).toBeNull();
		}
	};
}

it('「대상」에서 고른 쪽까지 묶음에 넣고, 저장하는 사이에 다음 참고로 넘어가 넣은 것도 차례대로 저장한다', async () => {
	const hub = files({ cover: { name: '표지', members: [{ item: site.id }] }, chart: { name: '차트', members: [] } });
	const { click, rows, pick, box, done, press } = await show(hub, 'item=deck-day&piece=page-2');
	expect(box().textContent).toContain('아직 들어간 묶음이 없습니다.');
	const gate = Promise.withResolvers<void>();
	hub.open = gate.promise;
	await pick('chart');
	await click('2쪽 넣기');
	expect(rows()).toEqual(['차트 · 2쪽 넣는 중입니다.']);
	expect(document.activeElement).toBe(box());
	// 고른 묶음은 다음 참고에서도 그대로다.
	await click('다음 항목');
	expect(rows()).toEqual(['표지 · 항목 전체 빼기']);
	await click('넣기', box());
	expect(rows()).toEqual(['표지 · 항목 전체 빼기', '차트 · 항목 전체 넣는 중입니다.']);
	expect(hub.sent).toEqual([]);
	gate.resolve();
	await done();
	expect(hub.stored.get('chart')?.members).toEqual([{ item: deck.id, piece: 'page-2' }, { item: site.id }]);
	expect(rows()).toEqual(['표지 · 항목 전체 빼기', '차트 · 항목 전체 빼기']);
	expect(box().querySelector<HTMLButtonElement>('form button')).toMatchObject({ disabled: true, textContent: expect.stringContaining('이미 들어 있습니다') });
	expect(await press('Escape', box())).toBe(true);
	expect(showFailure).not.toHaveBeenCalled();
});

it('묶음에서 뺀 참고는 되돌리면 있던 자리에 메모까지 돌아온다', async () => {
	const members = [{ item: deck.id, piece: 'page-1', note: '첫인상' }, { item: site.id }, { item: deck.id }];
	const hub = files({ cover: { name: '표지', members } });
	const { click, rows, done } = await show(hub, 'item=deck-day');
	expect(rows()).toEqual(['표지 · 1쪽 첫인상 빼기', '표지 · 항목 전체 빼기']);
	await click('「표지」에서 1쪽 빼기');
	await done();
	expect(hub.stored.get('cover')?.members).toEqual(members.slice(1));
	expect(showResult).toHaveBeenCalledExactlyOnceWith('「표지」에서 뺐습니다.', expect.objectContaining({ action: expect.objectContaining({ label: '되돌리기' }) }));
	showResult.mock.lastCall?.[1].action.run();
	await settle();
	await done();
	expect(hub.stored.get('cover')?.members).toEqual(members);
	expect(rows()).toEqual(['표지 · 1쪽 첫인상 빼기', '표지 · 항목 전체 빼기']);
});

it('다른 탭이 먼저 고쳐 거절되면 새로 읽은 묶음에 맞춰 넣고 빼며 이웃이 넣은 것은 그대로 둔다', async () => {
	const hub = files({ cover: { name: '표지', members: [{ item: deck.id }] } });
	const { click, done, box } = await show(hub, 'item=site-day');
	const cover = () => hub.stored.get('cover')?.members;
	const neighbour = (members: Member[]) => { hub.before = () => { hub.stored.set('cover', { name: '표지', members }); }; };
	neighbour([{ item: deck.id, piece: 'page-1' }, { item: deck.id }]);
	await click('넣기', box());
	await done();
	expect(cover()).toEqual([{ item: deck.id, piece: 'page-1' }, { item: deck.id }, { item: site.id }]);
	// 뺄 참고가 앞으로 밀려나도 이웃 자리를 빼지 않는다.
	neighbour([{ item: deck.id }, { item: site.id }]);
	await click('「표지」에서 항목 전체 빼기');
	await done();
	expect(cover()).toEqual([{ item: deck.id }]);
	// 이웃이 같은 참고를 넣었으면 두 번 넣지 않는다.
	neighbour([{ item: deck.id }, { item: site.id }]);
	await click('넣기', box());
	await done();
	expect(cover()).toEqual([{ item: deck.id }, { item: site.id }]);
	expect(showFailure).not.toHaveBeenCalled();
});

it('새 묶음은 이름만으로 만들어 이 참고를 넣고, 다른 묶음의 파일을 덮지 않으며 다음 참고도 거기에 넣는다', async () => {
	const hub = files({ cover: { name: '다른 표지', members: [] } });
	const { click, box, pick, type, done } = await show(hub, 'item=deck-day');
	await pick('');
	const button = () => part<HTMLButtonElement>(box(), 'form button');
	expect(button().disabled).toBe(true);
	await type(' Cover ');
	await click(button());
	await done();
	expect(hub.stored.get('cover')).toEqual({ name: '다른 표지', members: [] });
	expect(hub.stored.get('cover-2')).toEqual({ name: 'Cover', members: [{ item: deck.id }] });
	expect(part<HTMLSelectElement>(box(), 'select').value).toBe('cover-2');
	await click('다음 항목');
	await click('넣기', box());
	await done();
	expect(hub.stored.get('cover-2')?.members).toEqual([{ item: deck.id }, { item: site.id }]);
});

it('만들지 못한 묶음의 이름은 칸에 남고, 응답을 잃은 뒤 다시 눌러도 두 번 만들거나 넣지 않는다', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 5, 9) });
	const hub = files({});
	const { click, box, type, done } = await show(hub, 'item=deck-day');
	const button = () => part<HTMLButtonElement>(box(), 'form button');
	await type('첫인상');
	hub.before = () => 'refused';
	await click(button());
	await done();
	expect(showFailure.mock.lastCall?.[0]).toBe('「첫인상」에 넣지 못했습니다. 참고 자료를 확인해 주세요.');
	expect(part<HTMLInputElement>(box(), 'input').value).toBe('첫인상');
	hub.before = () => 'answer lost';
	await click(button());
	await done();
	expect(showFailure).toHaveBeenLastCalledWith('「첫인상」에 넣지 못했습니다. 저장 결과를 확인하지 못했습니다.', expect.any(Function), undefined, expect.any(String));
	showFailure.mock.lastCall?.[1]();
	await settle();
	await done();
	expect([...hub.stored]).toEqual([['set-20261205', { name: '첫인상', members: [{ item: deck.id }] }]]);
	expect(hub.sent).toHaveLength(1);
	expect(showFailure).toHaveBeenCalledTimes(2);
	vi.useRealTimers();
});

it('보던 묶음에서 마지막 자리를 빼면 상세가 닫히고 초점은 목록이나 검색으로 돌아간다', async () => {
	const hub = files({ cover: { name: '표지', members: [{ item: deck.id }, { item: site.id }] } });
	const { click, query, target, done } = await show(hub, 'set=cover&item=deck-day&member=1');
	await click('「표지」에서 항목 전체 빼기');
	await done();
	await settle();
	expect(query()).toEqual({ set: 'cover' });
	expect(document.activeElement).toBe(target.querySelector('button[data-entry=site-day]'));
});

it('주소가 없는 쪽을 가리키면 묶음에 넣을 수 없다', async () => {
	const { button, box } = await show(files({ cover: { name: '표지', members: [] } }), 'item=deck-day&piece=page-9');
	expect(button('9쪽 넣기', box()).disabled).toBe(true);
});

it('읽기 전용이면 들어간 묶음만 보이고 넣거나 뺄 수 없다', async () => {
	const { box, rows } = await show(files({ cover: { name: '표지', members: [{ item: deck.id }] } }, false), 'item=deck-day');
	expect(rows()).toEqual(['표지 · 항목 전체 빼기']);
	expect([...box().querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select')].every((one) => one.disabled)).toBe(true);
});

it('묶음 안의 타일은 고른 까닭을 제목 자리에 적고, 항목 이름과 쪽 번호는 그 아래 흐린 줄로 내린다', async () => {
	const members = [{ item: deck.id, piece: 'page-2', note: '무리를 색으로 가른다' }, { item: deck.id, piece: 'page-1' }];
	const { target, click } = await show(files({ chart: { name: '차트', members } }), 'set=chart');
	const lines = (index: number) => [...target.querySelectorAll('button[data-entry]')[index].querySelectorAll('[data-line]')]
		.map((line) => [line.getAttribute('data-line'), line.textContent.trim().replace(/\s+/g, ' ')]);
	expect(lines(0)).toEqual([['title', '무리를 색으로 가른다'], ['source', '낮 발표 · 2쪽']]);
	// 까닭이 없으면 항목 이름이 제목이다.
	expect(lines(1)).toEqual([['title', '낮 발표'], ['source', '1쪽']]);
	await click(part(target, 'button[data-entry]'));
	expect(target.querySelector('#library-detail-title')?.textContent).toBe('낮 발표');
});
