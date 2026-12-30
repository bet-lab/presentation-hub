/** 비교를 읽고 승인하거나 돌려보내는 동안 바뀐 실험, 겹친 알림, 잃은 답을 가른다. */
import { expect, it, vi } from 'vitest';
import { createReview, type ReviewState } from './changes.client.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const segment = (id: string) => ({ id, scene: 'rule', props: { title: id }, beats: [] });
const side = (id: string) => ({ number: 1, first: 0, count: 1, segment: segment(id) });
const deck = (...ids: string[]) => ({
	id: 'talk', title: '발표', kind: 'changed', canvas: { now: { w: 1280, h: 720 }, next: { w: 1280, h: 720 } }, settings: [], theme: false, both: false,
	segments: ids.map((id) => ({ id, kind: 'changed', moved: false, causes: ['props'], both: false, behind: false, now: side(id), next: side(id) }))
});
const changes = (more: object = {}) => ({
	live: 'live-1', head: 'head-1', base: 'base', tag: '"tag-1"', owner: 'files', blocks: [], built: { now: 'live-gen', next: 'trial-gen' },
	decks: [deck('one')], outside: [], files: ['decks/talk/deck.json'], setup: [], ...more
});
const drawnBy = (next: string) => ({ built: { now: 'live-gen', next } });
const building = { blocks: [{ code: 'build', message: '장면을 짓는 중입니다.' }] };
/** 요청을 더한 커밋이다. parent는 그 바로 앞의 커밋이다. */
const returned = (parent = 'head-1', commit = 'returned') => Response.json({ commit, parent, requests: ['a'] }, { status: 201 });
const refused = (status: number, message: string, more: object = {}) => Response.json({ message, ...more }, { status });
const note = { id: 1, deck: 'talk', segment: 'one', beat: null, stop: 0, number: 1, title: 'one', text: '고쳐 주세요.' };
const LOST = '보낸 고칠 점이 저장됐는지 확인하지 못했습니다. 다시 보내기 전에 요청 목록에 같은 글이 있는지 확인하세요.';

function source() {
	return Object.assign(new EventTarget(), {
		readyState: 1, close: vi.fn(),
		tell(this: EventTarget, type = 'decks', lastEventId = 'one') { this.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId })); }
	});
}

type Reply = Response | Error | Promise<Response>;
const session = (...replies: Reply[]) => resumed([], ...replies);
/** lost는 앞서 보내고 답을 받지 못한 글이 있는 덱이다. */
function resumed(lost: string[], ...replies: Reply[]) {
	const states: ReviewState[] = [];
	const [workspace, live] = [source(), source()];
	const request = vi.fn<typeof fetch>(async () => {
		const reply = replies.shift();
		if (!reply) throw new Error('준비한 응답보다 많이 불렀다');
		if (reply instanceof Error) throw reply;
		return reply;
	});
	const review = createReview({
		name: 'new-look', base: '/hub', lost, request, publish: (state) => states.push(state),
		openEvents: (url) => url.startsWith('/hub/w/') ? workspace : live
	});
	const last = () => states[states.length - 1];
	return { review, request, workspace, live, state: last, reply: (...more: Reply[]) => replies.push(...more) };
}

async function opened(...replies: Reply[]) {
	const found = session(Response.json(changes()), ...replies);
	found.review.start();
	await tick();
	expect(found.state().changes?.head).toBe('head-1');
	return found;
}

it('처음 읽는 동안을 알리고, 작업 공간이 없거나 읽지 못하면 까닭을 남긴다', async () => {
	const gate = Promise.withResolvers<Response>();
	const { review, request, state } = session(gate.promise);
	review.start();
	expect(state()).toMatchObject({ reading: true, changes: null });
	gate.resolve(Response.json(changes()));
	await tick();
	expect(state()).toMatchObject({ reading: false, stale: false, failure: null });
	expect(request.mock.calls[0]?.[0]).toBe('/hub/api/w/new-look/changes');

	for (const [reply, failure] of [
		[refused(404, '작업 공간을 찾지 못했습니다.'), { missing: true, message: '작업 공간을 찾지 못했습니다.' }],
		[refused(409, '진행 중인 작업과 실험 등록 상태를 확인하세요.'), { missing: false, message: '진행 중인 작업과 실험 등록 상태를 확인하세요.' }],
		[new Error('끊김'), { missing: false, message: '바뀐 슬라이드를 읽지 못했습니다. 연결을 확인하고 다시 읽으세요.' }],
		[Response.json({ live: 'x' }), { missing: false, message: '바뀐 슬라이드를 읽지 못했습니다. 연결을 확인하고 다시 읽으세요.' }]
	] as const) {
		const failed = session(reply, Response.json(changes()));
		failed.review.start();
		await tick();
		expect(failed.state()).toMatchObject({ reading: false, changes: null, failure });
		await failed.review.refresh();
		expect(failed.state()).toMatchObject({ failure: null, changes: { head: 'head-1' } });
	}
});

it('승인을 직접 불러도 변경이 없거나 자동 설정뿐이면 합치기를 보내지 않는다', async () => {
	for (const files of [[], ['.gitignore'], ['.gitignore', 'tsconfig.json']]) {
		const { review, request, state } = session(Response.json(changes({ decks: [], outside: files, files, setup: files })));
		review.start();
		await tick();
		expect(state().changes?.files).toEqual(files);
		await review.land();
		expect(request).toHaveBeenCalledOnce();
	}
});

it('겹친 알림은 하나로 묶어 읽고, 읽는 동안 온 알림은 끝난 뒤 한 번만 더 읽는다', async () => {
	const { workspace, live, request, reply, state } = await opened();
	const gate = Promise.withResolvers<Response>();
	reply(gate.promise, Response.json(changes()));
	workspace.tell();
	workspace.tell('build');
	live.tell();
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
	workspace.tell();
	live.tell('requests');
	workspace.tell();
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
	gate.resolve(Response.json(changes()));
	await tick();
	expect(request).toHaveBeenCalledTimes(3);
	expect(state()).toMatchObject({ stale: false, reading: false });
	// 구독할 때의 인사는 방금 읽은 상태다
	workspace.tell('build', 'greeting:one');
	await tick();
	expect(request).toHaveBeenCalledTimes(3);
});

it('보는 동안 커밋이 바뀌면 보던 목록을 남기고 승인을 끈다. 다시 읽어야 새 목록이 나온다', async () => {
	for (const more of [{ head: 'head-2' }, { live: 'live-2' }]) {
		const next = changes({ ...more, tag: '"tag-2"', decks: [deck('one', 'two')] });
		const { review, workspace, request, state, reply } = await opened(Response.json(next));
		workspace.tell();
		await tick();
		expect(state()).toMatchObject({ stale: 'content', changes: { head: 'head-1', live: 'live-1' } });
		await review.land();
		expect(request).toHaveBeenCalledTimes(2);
		// 이미 바뀐 것을 안다. 더 온 알림은 다시 읽지 않는다
		workspace.tell();
		await tick();
		expect(request).toHaveBeenCalledTimes(2);
		reply(Response.json(next));
		await review.refresh();
		expect(state()).toMatchObject({ stale: false, changes: more });
	}
});

it('커밋이 그대로면 막힌 까닭과 태그만 새로 받는다. 승인할 수 있던 목록이 달라지면 다시 보게 한다', async () => {
	const dirty = { tag: '"tag-2"', blocks: [{ code: 'dirty', message: '저장하지 않았습니다.' }] };
	const { workspace, state, reply } = await opened(Response.json(changes(dirty)));
	workspace.tell();
	await tick();
	expect(state()).toMatchObject({ stale: false, changes: dirty });
	reply(Response.json(changes()));
	workspace.tell();
	await tick();
	expect(state()).toMatchObject({ stale: false, changes: { tag: '"tag-1"', blocks: [] } });
	reply(Response.json(changes({ decks: [deck('three')] })));
	workspace.tell('build');
	await tick();
	expect(state()).toMatchObject({ stale: 'content' });

	// 처음부터 막혀 있던 목록은 승인할 수 없었으므로 달라져도 그대로 받는다
	const held = session(Response.json(changes(dirty)), Response.json(changes({ decks: [deck('one', 'two')] })));
	held.review.start();
	await tick();
	held.workspace.tell('build');
	await tick();
	expect(held.state()).toMatchObject({ stale: false, changes: { blocks: [], decks: [{ segments: [{ id: 'one' }, { id: 'two' }] }] } });
});

it('승인할 수 있던 목록의 장면이 새로 빌드되면 다시 보게 한다. 막혀 있던 목록은 새 세대를 그대로 받는다', async () => {
	for (const built of [{ now: 'live-gen', next: 'new-gen' }, { now: 'new-gen', next: 'trial-gen' }]) {
		const { workspace, state } = await opened(Response.json(changes({ built })));
		workspace.tell('build');
		await tick();
		expect(state()).toMatchObject({ stale: 'content', changes: drawnBy('trial-gen') });
	}

	const held = session(Response.json(changes(building)), Response.json(changes(drawnBy('new-gen'))));
	held.review.start();
	await tick();
	const shown = held.state().shown;
	held.workspace.tell('build');
	await tick();
	expect(held.state()).toMatchObject({ stale: false, changes: { blocks: [], ...drawnBy('new-gen') } });
	expect(held.state().shown).toBe(shown);

	// 세대를 잠깐 읽지 못한 답은 바뀐 것이 아니다. 앞에서 읽은 세대를 그대로 둔다
	held.reply(Response.json(changes({ built: { now: '', next: '' } })), Response.json(changes(drawnBy('newer-gen'))));
	held.workspace.tell('build');
	await tick();
	expect(held.state()).toMatchObject({ stale: false, changes: drawnBy('new-gen') });
	held.workspace.tell('build');
	await tick();
	expect(held.state()).toMatchObject({ stale: 'content' });
});

it('승인할 수 있던 목록은 짓느라 막힌 동안을 거쳐도, 다른 세대로 끝나면 다시 보게 한다', async () => {
	for (const [next, stale] of [['new-gen', 'content'], ['trial-gen', false]] as const) {
		const { workspace, state } = await opened(Response.json(changes(building)), Response.json(changes(drawnBy(next))));
		workspace.tell('decks');
		await tick();
		expect(state()).toMatchObject({ stale: false, changes: building });
		workspace.tell('build');
		await tick();
		// 보던 목록은 남기지만 이미 풀린 까닭은 보이지 않는다
		expect(state()).toMatchObject({ stale, changes: { blocks: [], ...drawnBy('trial-gen') } });
	}
});

it('장면을 짓는 동안 열었으면 알림이 이어진 뒤 한 번 더 읽어, 그사이 끝난 빌드를 놓치지 않는다', async () => {
	for (const early of [true, false]) {
		const { review, request, workspace, state } = session(Response.json(changes(building)), Response.json(changes()));
		review.start();
		if (early) workspace.dispatchEvent(new Event('open'));
		await tick();
		if (!early) workspace.dispatchEvent(new Event('open'));
		await tick();
		expect(request).toHaveBeenCalledTimes(2);
		expect(state()).toMatchObject({ stale: false, reading: false, changes: { blocks: [] } });
	}
});

it('뒤에서 다시 읽다 실패하면 보던 목록을 둔다. 작업 공간이 사라졌으면 알린다', async () => {
	const { workspace, state, reply } = await opened(refused(503, '읽지 못했습니다.'));
	workspace.tell();
	await tick();
	expect(state()).toMatchObject({ failure: null, stale: false, changes: { head: 'head-1' } });
	reply(refused(404, '작업 공간을 찾지 못했습니다.'));
	workspace.tell();
	await tick();
	expect(state().failure).toEqual({ missing: true, message: '작업 공간을 찾지 못했습니다.' });
});

it('승인은 화면을 연 때의 태그로 한 번만 보낸다', async () => {
	const gate = Promise.withResolvers<Response>();
	const { review, request, state, workspace } = await opened(gate.promise);
	const landing = [review.land(), review.land()];
	expect(state().doing).toBe('land');
	// 합치는 동안 온 알림은 제 결과일 수 있어 읽지 않는다
	workspace.tell();
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
	const [url, init] = request.mock.calls[1] ?? [];
	expect(url).toBe('/hub/api/experiments');
	expect(init).toMatchObject({ method: 'POST', body: '{"action":"land","name":"new-look"}' });
	expect(new Headers(init?.headers).get('if-match')).toBe('"tag-1"');
	gate.resolve(Response.json({
		state: 'landed', commit: 'x', kept: [{ deck: 'a', segments: ['b', 'c'] }, { deck: 'd', segments: ['e'] }], unkept: [{ deck: 'wide', message: '비율이 바뀌었습니다.' }]
	}));
	await Promise.all(landing);
	expect(state()).toMatchObject({
		doing: null, landed: true, problem: null, looks: ['슬라이드 3장의 앞 모습을 버전으로 남겼습니다.', 'wide: 비율이 바뀌었습니다.']
	});
	workspace.tell();
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
});

it('태그가 없거나 막혔으면 승인을 보내지 않는다', async () => {
	for (const more of [{ tag: '' }, { blocks: [{ code: 'both', message: '막혔습니다.' }] }]) {
		const { review, request } = session(Response.json(changes(more)));
		review.start();
		await tick();
		await review.land();
		expect(request).toHaveBeenCalledTimes(1);
	}
});

it('본 뒤에 바뀐 실험이면 다시 읽게 하고, 저절로 다시 보내지 않는다', async () => {
	const { review, request, state } = await opened(refused(412, '내용이 바뀌었습니다.'), Response.json(changes({ head: 'head-2' })));
	await review.land();
	expect(state()).toMatchObject({ stale: 'content', doing: null, landed: false, problem: null });
	await review.land();
	expect(request.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'GET']);
});

it('거절한 까닭은 줄마다 나눠 남긴다. 막힌 까닭이 달라졌을 수 있으면 목록을 다시 읽는다', async () => {
	const failed = await opened(refused(422, '합친 내용이 검사를 통과하지 못했습니다.\n장면 a: 오류\n장면 b: 오류'));
	await failed.review.land();
	expect(failed.state()).toMatchObject({ doing: null, stale: false });
	expect(failed.state().problem).toEqual({ lines: ['합친 내용이 검사를 통과하지 못했습니다.', '장면 a: 오류', '장면 b: 오류'], decks: [] });
	expect(failed.request).toHaveBeenCalledTimes(2);

	const crossed = { blocks: [{ code: 'both', message: '같은 구간을 다르게 고쳤습니다.' }] };
	const both = await opened(refused(409, '같은 구간을 다르게 고쳤습니다.'), Response.json(changes(crossed)));
	await both.review.land();
	await tick();
	expect(both.state()).toMatchObject({ problem: { lines: ['같은 구간을 다르게 고쳤습니다.'] }, changes: crossed });

	const denied = await opened(refused(403, '이 작업 공간은 읽기 전용입니다.'));
	await denied.review.land();
	expect(denied.state().problem?.lines).toEqual(['이 작업 공간은 읽기 전용입니다.']);
});

it('막힌 까닭과 같은 거절은 그 까닭이 풀리면 걷고, 목록에 나오지 않는 거절은 남긴다', async () => {
	const [{ message }] = building.blocks;
	const { review, workspace, state } = await opened(refused(409, message), Response.json(changes(building)), Response.json(changes()));
	await review.land();
	await tick();
	expect(state()).toMatchObject({ problem: { lines: [message] }, changes: building });
	workspace.tell('build');
	await tick();
	expect(state()).toMatchObject({ problem: null, stale: false, changes: { blocks: [] } });

	const other = await opened(refused(409, '구간을 그리지 못했습니다.'), Response.json(changes()), Response.json(changes()));
	await other.review.land();
	await tick();
	other.workspace.tell('build');
	await tick();
	expect(other.state()).toMatchObject({ problem: { lines: ['구간을 그리지 못했습니다.'] }, stale: false });
});

it('승인의 결과를 모르면 다시 보내지 않고 목록부터 읽는다. 남은 것이 없으면 합쳐진 것이다', async () => {
	const done = await opened(refused(503, '모릅니다.'), Response.json(changes({ live: 'live-2', base: 'head-1', decks: [], outside: [] })));
	await done.review.land();
	await tick();
	expect(done.state()).toMatchObject({ landed: true, problem: null, stale: false });

	const left = await opened(new Error('끊김'), Response.json(changes()));
	await left.review.land();
	await tick();
	expect(left.request).toHaveBeenCalledTimes(3);
	expect(left.state()).toMatchObject({ landed: false, stale: false, problem: { lines: ['합쳤는지 확인하지 못했습니다. 다시 읽은 목록에 바뀐 슬라이드가 남아 있으면 아직 합치지 않은 것입니다.'] } });

	const moved = await opened(refused(503, '모릅니다.'), Response.json(changes({ head: 'head-2' })));
	await moved.review.land();
	await tick();
	expect(moved.state()).toMatchObject({ landed: false, stale: 'content' });

	// 합치지 않은 채 실험의 수정을 모두 되돌려도 바뀐 구간이 없어진다
	const undone = await opened(refused(503, '모릅니다.'), Response.json(changes()), Response.json(changes({ head: 'head-2', decks: [] })));
	await undone.review.land();
	await tick();
	undone.workspace.tell();
	await tick();
	expect(undone.state()).toMatchObject({ landed: false, stale: 'content' });
});

it('고칠 점은 한 번에 보내고, 제가 만든 커밋이면 다시 보라고 하지 않는다', async () => {
	const gate = Promise.withResolvers<Response>();
	const own = changes({ head: 'returned', tag: '"tag-2"', outside: ['decks/talk/requests/a.json'] });
	const { review, request, state, workspace } = await opened(gate.promise, Response.json(own), Response.json(changes({ head: 'later' })));
	const sending = [review.giveBack([note]), review.giveBack([note])];
	expect(state().doing).toBe('return');
	workspace.tell('requests');
	await tick();
	expect(request).toHaveBeenCalledTimes(2);
	expect(request.mock.calls[1]?.[0]).toBe('/hub/api/w/new-look/changes/return');
	expect(request.mock.calls[1]?.[1]?.body).toBe('{"notes":[{"deck":"talk","segment":"one","beat":null,"text":"고쳐 주세요."}]}');
	gate.resolve(returned());
	expect(await Promise.all(sending)).toEqual([{ sent: true, unsure: false, gone: [] }, null]);
	await tick();
	expect(state()).toMatchObject({ doing: null, stale: false, problem: null, changes: { head: 'returned', tag: '"tag-2"' } });
	// 요청 파일만 더한 커밋이라 받아 둔 그림을 그대로 쓴다
	expect(state().shown).toEqual({ live: 'live-1', head: 'head-1' });
	await review.refresh();
	expect(state().shown).toEqual({ live: 'live-1', head: 'later' });
});

it('돌려보내는 사이 다른 저장이 끼었으면 다시 보게 한다', async () => {
	for (const more of [{ head: 'returned', decks: [deck('one', 'two')] }, { head: 'later' }, { head: 'returned', live: 'live-2' }]) {
		const { review, state } = await opened(returned(), Response.json(changes(more)));
		await review.giveBack([note]);
		await tick();
		expect(state()).toMatchObject({ stale: 'content', changes: { head: 'head-1' } });
	}
});

it('돌려보내며 보지 못한 저장을 함께 남겼으면 다시 보게 한다. 제 커밋 위에 이어 보낸 것이면 그대로 둔다', async () => {
	// 장면 코드만 더 고치면 비교의 목록은 그대로다
	const mixed = await opened(returned('autosaved'), Response.json(changes({ head: 'returned', tag: '"tag-2"' })));
	await mixed.review.giveBack([note]);
	await tick();
	expect(mixed.state()).toMatchObject({ stale: 'content', problem: null, changes: { head: 'head-1', tag: '"tag-1"' } });

	const twice = await opened(returned(), refused(503, '읽지 못했습니다.'), returned('returned', 'again'), Response.json(changes({ head: 'again', tag: '"tag-3"' })));
	await twice.review.giveBack([note]);
	await tick();
	await twice.review.giveBack([note]);
	await tick();
	expect(twice.state()).toMatchObject({ stale: false, changes: { head: 'again', tag: '"tag-3"' } });
});

it('앞서 보내고 답을 받지 못한 글이 있으면 처음 읽은 목록과 함께 알리고, 다시 읽으면 걷는다', async () => {
	const problem = { lines: [LOST], decks: ['talk'] };
	const { review, state, workspace, reply } = resumed(['talk'], refused(503, '읽지 못했습니다.'), Response.json(changes()), Response.json(changes()));
	review.start();
	await tick();
	expect(state()).toMatchObject({ changes: null, failure: { message: '읽지 못했습니다.' } });
	await review.refresh();
	expect(state()).toMatchObject({ changes: { head: 'head-1' }, problem });
	workspace.tell();
	await tick();
	expect(state().problem).toEqual(problem);
	reply(Response.json(changes()));
	await review.refresh();
	expect(state().problem).toBeNull();
});

it('돌려보내지 못한 까닭마다 글을 남기게 답한다', async () => {
	const gone = [{ deck: 'talk', segment: 'one' }];
	for (const [reply, lines, decks, missing] of [
		// 여러 덱에 적은 글이면 어느 것인지 목록에서 찾기 어렵다
		[refused(409, '갈 곳이 없습니다.', { gone }), ['갈 곳이 없습니다.', '찾지 못한 슬라이드: 「발표」 1번 「one」'], [], gone],
		[refused(409, '라이브를 따라잡는 중입니다.'), ['라이브를 따라잡는 중입니다.'], [], []],
		[refused(403, '요청을 남길 수 없습니다.'), ['요청을 남길 수 없습니다.'], [], []],
		[refused(422, '요청과 대상을 확인하세요.'), ['요청과 대상을 확인하세요.'], [], []],
		[new Response('', { status: 413 }), ['고칠 점이 너무 깁니다. 글을 줄이거나 나눠 보내세요. 쓴 글은 그대로 있습니다.'], [], []],
		[new Response('', { status: 400 }), ['고칠 점을 보내지 못했습니다. 쓴 글은 그대로 있습니다.'], [], []],
		[refused(503, '모릅니다.'), [LOST], ['talk'], []],
		[new Error('끊김'), [LOST], ['talk'], []],
		[Response.json({ commit: 'returned', requests: ['a'] }, { status: 201 }), [LOST], ['talk'], []]
	] as const) {
		const { review, state } = await opened(reply, Response.json(changes()));
		expect(await review.giveBack([note])).toEqual({ sent: false, unsure: lines[0] === LOST, gone: missing });
		expect(state()).toMatchObject({ doing: null, landed: false });
		expect(state().problem).toEqual({ lines, decks });
	}
});

it('끊긴 알림은 다시 잇고, 이은 뒤에는 그사이의 변경을 읽는다', async () => {
	vi.useFakeTimers();
	try {
		const states: ReviewState[] = [];
		const made: ReturnType<typeof source>[] = [];
		const request = vi.fn(async () => Response.json(changes()));
		const review = createReview({
			name: 'new-look', base: '', request, publish: (state) => states.push(state),
			openEvents: () => { const next = source(); made.push(next); return next; }
		});
		review.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(made).toHaveLength(2);
		const [first] = made;
		// 처음 이어질 때는 방금 읽기 시작한 목록이 있다
		first?.dispatchEvent(new Event('open'));
		await vi.advanceTimersByTimeAsync(0);
		expect(request).toHaveBeenCalledTimes(1);
		if (first) first.readyState = 2;
		first?.dispatchEvent(new Event('error'));
		await vi.advanceTimersByTimeAsync(3000);
		expect(made).toHaveLength(3);
		made[2]?.dispatchEvent(new Event('open'));
		await vi.advanceTimersByTimeAsync(0);
		expect(request).toHaveBeenCalledTimes(2);
		review.dispose();
		expect(made.slice(1).every(({ close }) => close.mock.calls.length === 1)).toBe(true);
		made[2]?.tell();
		await vi.advanceTimersByTimeAsync(5000);
		expect(request).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

it('고칠 점 본문과 함께 처음 가리킨 실험과 라이브 판, 그 판의 멈춤점과 번호를 보낸다', async () => {
	const { review, request } = await opened(returned(), Response.json(changes()));
	const region = { x: 20, y: 40, w: 64, h: 32 };
	const target = { revision: 'a'.repeat(40), generation: 'c'.repeat(16), marks: [{ n: 1, region, object: { name: '제목' } }],
		reference: { segment: 'one', canvas: { w: 1280, h: 800 }, marks: [{ n: 2, region }], revision: 'b'.repeat(40), generation: 'd'.repeat(16) } };
	const text = '①을 ②처럼';
	const focus = { stop: 1, beat: 0.5, ...target, picture: 'e'.repeat(64), reference: { ...target.reference, picture: 'f'.repeat(64) } };
	await review.giveBack([{ ...note, text, beat: 0.5, focus }]);
	expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toEqual({ notes: [{ deck: 'talk', segment: 'one', beat: 0.5, text, ...target }] });
});

const warning = { state: 'warning', token: 'a'.repeat(64), message: '덱 book · 2번 · sample-card' };

it('범위를 승인하는 동안 읽던 비교에서 내용이나 편집권이 바뀌거나 승인이 막히면 보내지 않는다', async () => {
	for (const [more, stale] of [
		[{ live: 'live-2', tag: '"tag-2"' }, 'content'], [{ owner: 'hub', tag: '"tag-2"' }, 'owner'],
		[{ tag: '"tag-2"' }, 'revision'], [building, false]
	] as const) {
		const gate = Promise.withResolvers<Response>();
		const { review, state, workspace, request } = await opened(gate.promise);
		review.setAsking(true);
		expect(state().asking).toEqual({ tag: '"tag-1"' });
		workspace.tell();
		const sending = review.land();
		gate.resolve(Response.json(changes(more)));
		await sending;
		expect(state()).toMatchObject({ asking: null, stale, landed: false });
		expect(request).toHaveBeenCalledTimes(2);
	}
});

it('범위 확인 중 알림이 끊기면 실험을 바로 확인하고 조회가 실패하면 다시 읽게 한다', async () => {
	for (const status of [404, 503]) {
		const { review, state, workspace, request } = await opened(refused(status, '비교를 열 수 없습니다.'));
		review.setAsking(true);
		workspace.dispatchEvent(new Event('error'));
		await tick();
		expect(state()).toMatchObject({ asking: null, failure: { missing: status === 404, message: '비교를 열 수 없습니다.' } });
		review.setAsking(true);
		await review.land();
		expect(state().asking).toBeNull();
		expect(request).toHaveBeenCalledTimes(2);
	}
});

it('범위를 확인하다 취소한 뒤 같은 판을 다시 열어도 앞선 승인은 사라지고 새 승인만 누락 확인으로 이어진다', async () => {
	const gate = Promise.withResolvers<Response>();
	const { review, state, live, request } = await opened(gate.promise, Response.json(warning, { status: 409 }), Response.json({ state: 'landed' }));
	review.setAsking(true);
	live.tell();
	const cancelled = review.land();
	review.setAsking(false);
	review.setAsking(true);
	gate.resolve(Response.json(changes()));
	await cancelled;
	expect(state().asking).toEqual({ tag: '"tag-1"' });
	expect(request).toHaveBeenCalledTimes(2);
	await Promise.all([review.land(), review.land()]);
	expect(state()).toMatchObject({ asking: null, warning: { ...warning, tag: '"tag-1"' } });
	await review.land();
	expect(request).toHaveBeenCalledTimes(3);
	await review.land(warning.token);
	expect(state().landed).toBe(true);
	const posts = request.mock.calls.filter(([, init]) => init?.method === 'POST');
	expect(posts.map(([, init]) => new Headers(init?.headers).get('if-match'))).toEqual(['"tag-1"', '"tag-1"']);
	expect(posts.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
		{ action: 'land', name: 'new-look' }, { action: 'land', name: 'new-look', confirmMissing: warning.token }
	]);
});

it.each(['live', 'head'] as const)('누락 확인 중 %s 커밋이 바뀌면 이전 확인을 버리고 다시 읽게 한다', async (side) => {
	const { review, state, live, workspace } = await opened(
		Response.json(warning, { status: 409 }), Response.json(changes({ [side]: 'new', tag: '"tag-2"' }))
	);
	await review.land();
	expect(state()).toMatchObject({ warning, landed: false, problem: null });
	(side === 'live' ? live : workspace).tell();
	await tick();
	expect(state()).toMatchObject({ warning: null, stale: 'content', landed: false });
});

it('두 커밋이 같아도 편집권을 넘겨 태그가 바뀌면 이전 누락 확인을 새 판에 보내지 않는다', async () => {
	const handed = changes({ owner: 'hub', tag: '"tag-2"' });
	const { review, workspace, state, request } = await opened(Response.json(warning, { status: 409 }), Response.json(handed),
		Response.json(handed), Response.json(warning, { status: 409 }), Response.json({ state: 'landed' }));
	await review.land();
	expect(state().warning).toEqual({ ...warning, tag: '"tag-1"' });
	workspace.tell();
	await tick();
	expect(state()).toMatchObject({ stale: 'owner', warning: null });
	workspace.tell();
	await tick();
	expect(state().stale).toBe('owner');
	await review.land(warning.token);
	expect(request).toHaveBeenCalledTimes(3);
	await review.refresh();
	await review.land();
	expect(state().warning).toEqual({ ...warning, tag: '"tag-2"' });
	await review.land(warning.token);
	const posts = request.mock.calls.filter(([, init]) => init?.method === 'POST');
	expect(posts.map(([, init]) => new Headers(init?.headers).get('if-match'))).toEqual(['"tag-1"', '"tag-2"', '"tag-2"']);
	expect(state().landed).toBe(true);
});

it('커밋과 편집자가 그대로인 채 판만 달라지면 확인을 버리고 원인을 단정하지 않는다', async () => {
	for (const more of [{ tag: '"tag-2"' }, { tag: '', blocks: [{ code: 'readonly', message: '읽기 전용입니다.' }] }]) {
		const { review, request, workspace, state } = await opened(Response.json(warning, { status: 409 }), Response.json(changes(more)));
		await review.land();
		workspace.tell();
		await tick();
		expect(state()).toMatchObject({ warning: null, stale: 'revision', changes: { blocks: more.blocks ?? [] } });
		await review.land(warning.token);
		await review.land();
		expect(request).toHaveBeenCalledTimes(3);
	}
});

it('허브의 실험을 읽기 전용으로 다시 읽어 태그가 없으면 편집자를 넘겼다고 단정하지 않는다', async () => {
	const blocks = [{ code: 'readonly', message: '읽기 전용입니다.' }];
	const { review, state } = session(Response.json(changes({ owner: 'hub' })), Response.json(warning, { status: 409 }),
		refused(412, '내용이 바뀌었습니다.'), Response.json(changes({ tag: '', blocks })));
	review.start();
	await tick();
	await review.land();
	await review.land(warning.token);
	expect(state()).toMatchObject({ warning: null, stale: 'revision', changes: { blocks } });
});

it('알림보다 확인 요청의 거절이 먼저 와도 편집권만 바뀌었는지 확인한다', async () => {
	const handed = changes({ owner: 'hub', tag: '"tag-2"' });
	const { review, request, state } = await opened(Response.json(warning, { status: 409 }), refused(412, '내용이 바뀌었습니다.'), Response.json(handed));
	await review.land();
	await review.land(warning.token);
	expect(state()).toMatchObject({ stale: 'owner', warning: null });
	await review.land();
	expect(request.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'POST', 'GET']);
});

it('승인 거절 뒤 비교를 읽지 못하면 그 오류를 알리고 이전 확인으로 합치지 않는다', async () => {
	const { review, request, state } = await opened(Response.json(warning, { status: 409 }), refused(412, '내용이 바뀌었습니다.'), refused(404, '실험을 찾지 못했습니다.'));
	await review.land();
	await review.land(warning.token);
	expect(state()).toMatchObject({ warning: null, failure: { missing: true, message: '실험을 찾지 못했습니다.' } });
	await review.land(warning.token);
	await review.land();
	expect(request).toHaveBeenCalledTimes(4);
});

it.each([
	['hub', 503], ['files', 503], ['hub', 404], ['hub', 200], ['files', 200]
] as const)('승인 거절 뒤 편집자가 %s이고 조회가 %i이면 보류된 알림과 새 알림이 다시 읽기를 대신하지 않는다', async (owner, status) => {
	const pending = Promise.withResolvers<Response>();
	const latest = changes({ owner, tag: '"tag-2"' });
	const check = status === 200 ? Response.json(latest) : refused(status, '비교를 읽지 못했습니다.');
	const { review, request, state, workspace, live } = await opened(Response.json(warning, { status: 409 }),
		pending.promise, check, Response.json(latest), Response.json(warning, { status: 409 }));
	await review.land();
	const confirming = review.land(warning.token);
	workspace.tell();
	pending.resolve(refused(412, '다시 확인하세요.'));
	await confirming;
	await tick();
	expect(state()).toMatchObject({ warning: null, changes: { tag: '"tag-1"' } });
	if (status === 200) expect(state().stale).toBe(owner === 'hub' ? 'owner' : 'revision');
	else expect(state().failure).toEqual({ missing: status === 404, message: '비교를 읽지 못했습니다.' });
	const waiting = state();
	live.tell('build');
	await tick();
	await review.land(warning.token);
	await review.land();
	expect(state()).toBe(waiting);
	expect(request).toHaveBeenCalledTimes(4);

	await review.refresh();
	expect(state()).toMatchObject({ failure: null, stale: false, changes: latest });
	await review.land(warning.token);
	expect(request).toHaveBeenCalledTimes(5);
	await review.land();
	expect(state().warning).toEqual({ ...warning, tag: latest.tag });
	expect(JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body))).toEqual({ action: 'land', name: 'new-look' });
});

it('승인 거절 뒤 다시 읽기가 실패하면 오류를 남기고 성공한 뒤부터 알림으로 갱신한다', async () => {
	const latest = changes({ tag: '"tag-2"' });
	const { review, state, workspace, request } = await opened(refused(412, '다시 확인하세요.'), new Error('끊김'),
		refused(503, '연결을 확인하세요.'), Response.json(latest), Response.json(changes({ head: 'head-2' })));
	await review.land();
	await review.refresh();
	workspace.tell();
	await tick();
	expect(state().failure?.message).toBe('연결을 확인하세요.');
	expect(request).toHaveBeenCalledTimes(4);
	await review.refresh();
	expect(state()).toMatchObject({ changes: latest, failure: null, stale: false });
	workspace.tell();
	await tick();
	expect(state().stale).toBe('content');
});

it('편집권과 함께 내용도 바뀌면 내용 변경을 알린다', async () => {
	const handed = changes({ owner: 'hub', tag: '"tag-2"', head: 'head-2' });
	const { review, workspace, state } = await opened(Response.json(warning, { status: 409 }), Response.json(handed));
	await review.land();
	workspace.tell();
	await tick();
	expect(state()).toMatchObject({ stale: 'content', warning: null });
});

it('누락 확인 중 비교를 다시 읽지 못하면 이유를 알리고 이전 확인값으로는 합치지 않는다', async () => {
	for (const reply of [refused(404, '실험을 찾지 못했습니다.'), refused(503, '읽지 못했습니다.'), Response.json({}), new Error()]) {
		const { review, state, workspace, request } = await opened(Response.json(warning, { status: 409 }), reply);
		await review.land();
		workspace.tell();
		await tick();
		expect(state()).toMatchObject({ warning: null, failure: { missing: reply instanceof Response && reply.status === 404 } });
		await review.land(warning.token);
		await review.land();
		expect(request).toHaveBeenCalledTimes(3);
	}
});

it('누락 확인 중 실험의 알림이 끊기면 재연결을 기다리지 않고 실험이 남아 있는지 확인한다', async () => {
	const { review, state, workspace } = await opened(Response.json(warning, { status: 409 }), refused(404, '실험을 찾지 못했습니다.'));
	await review.land();
	workspace.dispatchEvent(new Event('error'));
	await tick();
	expect(state()).toMatchObject({ warning: null, failure: { missing: true, message: '실험을 찾지 못했습니다.' } });
});

it('누락 확인 도중 비교가 끝나기 전에 승인해도 판이 달라졌거나 승인할 수 없으면 보내지 않는다', async () => {
	for (const reply of [refused(404, '실험을 찾지 못했습니다.'), Response.json(changes({ tag: '"tag-2"' })), Response.json(changes(building))]) {
		const pending = Promise.withResolvers<Response>();
		const { review, state, live, request } = await opened(Response.json(warning, { status: 409 }), pending.promise);
		await review.land();
		live.tell();
		const confirming = review.land(warning.token);
		pending.resolve(reply);
		await confirming;
		expect(state().warning).toBeNull();
		expect(request).toHaveBeenCalledTimes(3);
	}
});

it('뒤에서 읽은 비교가 같으면 누락 확인을 유지하고 한 번만 승인할 수 있다', async () => {
	const { review, state, workspace, request } = await opened(Response.json(warning, { status: 409 }), Response.json(changes()),
		Response.json({ state: 'landed' }));
	await review.land();
	workspace.tell();
	await tick();
	expect(state().warning).toEqual({ ...warning, tag: '"tag-1"' });
	await Promise.all([review.land(warning.token), review.land(warning.token)]);
	expect(state().landed).toBe(true);
	expect(request).toHaveBeenCalledTimes(4);
});

it('확인을 취소해도 보던 비교는 남고, 다시 확인하면 같은 태그와 확인값을 보낸다', async () => {
	const { review, state, request } = await opened(Response.json(warning, { status: 409 }), Response.json(warning, { status: 409 }),
		Response.json({ state: 'landed', commit: 'x' }));
	await review.land();
	review.cancelWarning();
	expect(state()).toMatchObject({ changes: { live: 'live-1', head: 'head-1' }, warning: null, landed: false });
	await review.land();
	await review.land(warning.token);
	expect(state()).toMatchObject({ warning: null, landed: true });
	const init = request.mock.calls.at(-1)?.[1];
	expect(new Headers(init?.headers).get('if-match')).toBe('"tag-1"');
	expect(JSON.parse(String(init?.body))).toEqual({ action: 'land', name: 'new-look', confirmMissing: warning.token });
});
