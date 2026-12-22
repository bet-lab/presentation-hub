/** 실제 항목 변경 규칙으로 서버 값을 만들고, 화면의 조건부 쓰기와 뒤이어 온 원문을 비교한다. */
import { expect, it } from 'vitest';
import { changes, marking, prepareJudgment, reviseJudgment } from './browser.client.ts';
import { editLibraryItem, type ItemPatchJson, type LibraryItemJson } from './catalog.client.ts';
import { createEditor } from './editor.svelte.ts';

const reasons = { v: 1 as const, like: ['여백', '크기'], dislike: ['여백', '가독성'] };
const item: LibraryItemJson = {
	v: 1, id: 'site-day', title: '낮', kind: 'site', tags: [], media: [],
	collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, rights: { note: '직접 제작' }
};

function fixture(like?: boolean) {
	let file = like === undefined ? item : { ...item, marks: { like } };
	let revision = 0;
	let writable = true;
	let offline = false;
	let lost = false;
	let after: ItemPatchJson | undefined;
	let pause: (() => Promise<void>) | undefined;
	const writes: [string, ItemPatchJson][] = [];
	const tag = () => '"' + revision + '"';
	function commit(patch: ItemPatchJson) {
		const result = editLibraryItem('library/items/site-day.json', file, patch, reasons, []);
		if (!result.ok) throw new Error(JSON.stringify(result.issues));
		file = result.value;
		revision++;
	}
	const editor = createEditor<LibraryItemJson, ItemPatchJson>({
		url: '/api/library/items/site-day', signal: new AbortController().signal, saved: () => {},
		writable: () => writable, parse: () => file, prepare: prepareJudgment,
		request: async (_, options) => {
			if (options?.method !== 'PUT') {
				if (offline) throw new Error('읽기 실패');
				const response = Response.json(file, { headers: { etag: tag() } });
				await pause?.();
				return response;
			}
			const match = new Headers(options.headers).get('if-match') ?? '';
			const patch: ItemPatchJson = JSON.parse(String(options.body));
			writes.push([match, patch]);
			if (match !== tag()) return Response.json({ message: '다른 판' }, { status: 412 });
			commit(patch);
			if (after) commit(after);
			if (lost) {
				lost = false;
				throw new Error('응답 유실');
			}
			return new Response(null, { status: 204 });
		}
	});
	return {
		editor, commit, writes, tag, current: () => marking(file, null),
		readonly: () => { writable = false; },
		disconnect: (value: boolean) => { offline = value; },
		loseResponse: () => { lost = true; },
		delayRead: () => {
			const started = Promise.withResolvers<void>();
			const gate = Promise.withResolvers<void>();
			pause = () => {
				pause = undefined;
				started.resolve();
				return gate.promise;
			};
			return { started: started.promise, release: gate.resolve };
		},
		intervene: (patch: ItemPatchJson) => { after = patch; }
	};
}

async function conflict(like?: boolean) {
	const f = fixture(like);
	await f.editor.refresh();
	const base = f.editor.base?.value;
	if (!base) throw new Error('원문을 읽지 못했습니다.');
	const direction = like ?? true;
	f.editor.change(changes(base, { ...f.current(), like: direction, reasons: ['여백'] }));
	f.commit({ marks: { like: !direction, note: '다른 메모' }, favorite: true });
	await f.editor.refresh();
	return f;
}

for (const like of [undefined, true, false]) {
	const initial = like === undefined ? '미정' : like ? '좋아요' : '싫어요';
	it(initial + '에서 고른 공통 까닭은 반대 방향에 붙지 않고 한 번 더 확인한다', async () => {
		const { editor, tag, writes, current } = await conflict(like);
		const target = like ?? true;
		expect(editor.split).toBe(true);
		await editor.submit(tag());
		expect(current()).toEqual({ like: target, reasons: [], note: '다른 메모', favorite: true });
		expect(writes).toEqual([['"1"', { marks: { like: target, reasons: [] } }]]);
		expect(editor.saved).toBe(false);
		expect(editor.partial).toBe(true);
		expect(editor.draft).toEqual({ marks: { reasons: ['여백'] } });
		expect(editor.remote).toBeNull();
		await editor.refresh();
		await editor.refresh();
		expect(writes).toHaveLength(1);
		await editor.submit();
		expect(writes[1]).toEqual(['"2"', { marks: { reasons: ['여백'] } }]);
		expect(current()).toEqual({ like: target, reasons: ['여백'], note: '다른 메모', favorite: true });
		expect(editor.saved).toBe(true);
		expect(editor.partial).toBe(false);
		expect(editor.draft).toBeNull();
	});
}

it('두 번의 412와 첫 저장 뒤 새 반대 판정에서도 승인한 태그에만 쓰고 까닭을 보존한다', async () => {
	const { editor, tag, writes, current, commit } = await conflict(true);
	for (const note of ['두 번째', '세 번째']) {
		const old = tag();
		commit({ marks: { note } });
		await editor.submit(old);
		await editor.submit(old);
		await editor.submit();
		expect(editor.remote?.tag).toBe(tag());
		expect(editor.draft?.marks?.reasons).toEqual(['여백']);
	}
	expect(writes).toHaveLength(2);
	await editor.submit(tag());
	commit({ marks: { like: false, note: '넷째' } });
	await editor.refresh();
	await editor.submit();
	expect(writes).toHaveLength(3);
	expect(current().like).toBe(false);
	await editor.submit(tag());
	await editor.submit();
	expect(current()).toEqual({ like: true, reasons: ['여백'], note: '넷째', favorite: true });
	expect(writes.map(([id]) => id)).toEqual(['"1"', '"2"', '"3"', '"5"', '"6"']);
});

it('판정 저장 응답을 잃으면 새 태그를 확인한 뒤 까닭만 보낸다', async () => {
	const { editor, tag, writes, loseResponse, current } = await conflict();
	loseResponse();
	await editor.submit(tag());
	expect(editor.saved).toBe(false);
	expect(editor.failure).toContain('저장 결과');
	expect(editor.remote?.tag).toBe(tag());
	await editor.submit();
	expect(writes).toHaveLength(1);
	await editor.submit(tag());
	expect(writes[1]).toEqual(['"2"', { marks: { reasons: ['여백'] } }]);
	expect(current()).toEqual({ like: true, reasons: ['여백'], note: '다른 메모', favorite: true });
	expect(editor.saved).toBe(true);
});

it('응답 유실 뒤 알림으로 다시 읽는 동안 이전 조회가 끝나도 옛 판을 승인할 수 없다', async () => {
	const { editor, tag, writes, loseResponse, delayRead, commit } = await conflict();
	const old = tag();
	loseResponse();
	const first = delayRead();
	const submit = editor.submit(old);
	await first.started;
	commit({ marks: { note: '알림으로 읽을 메모' } });
	const last = delayRead();
	const event = editor.refresh();
	await last.started;
	first.release();
	await submit;
	expect(editor.saving).toBe(true);
	expect(editor.editable).toBe(false);
	await editor.submit(old);
	last.release();
	await event;
	expect(writes).toHaveLength(1);
	expect(editor.remote?.tag).toBe(tag());
	expect(editor.remote?.value.marks?.note).toBe('알림으로 읽을 메모');
	expect(editor.split).toBe(false);
	expect(editor.editable).toBe(true);
});

it('보류한 까닭을 저장할 때 412가 이어져도 반대 방향에 까닭만 다시 보내지 않는다', async () => {
	const { editor, tag, writes, current, commit } = await conflict(true);
	await editor.submit(tag());
	commit({ marks: { like: false } });
	await editor.submit();
	const first = tag();
	expect(editor.remote?.tag).toBe(first);
	expect(editor.split).toBe(true);
	commit({ marks: { note: '다시 쓴 메모' } });
	await editor.submit(first);
	await editor.submit(first);
	expect(editor.remote?.tag).toBe(tag());
	expect(writes).toHaveLength(3);
	expect(current()).toEqual({ like: false, reasons: [], note: '다시 쓴 메모', favorite: true });
	await editor.submit(tag());
	expect(current().reasons).toEqual([]);
	expect(editor.partial).toBe(true);
	await editor.submit();
	expect(current()).toEqual({ like: true, reasons: ['여백'], note: '다시 쓴 메모', favorite: true });
	expect(writes.slice(1)).toEqual([
		['"2"', { marks: { reasons: ['여백'] } }],
		['"3"', { marks: { like: true, reasons: [] } }],
		['"4"', { marks: { like: true, reasons: [] } }],
		['"5"', { marks: { reasons: ['여백'] } }]
	]);
});

it('두 번째 응답을 잃고 반대 판정이 도착해도 보류한 까닭은 처음 선택한 방향에만 쓴다', async () => {
	const { editor, tag, writes, loseResponse, current, commit } = await conflict(false);
	await editor.submit(tag());
	loseResponse();
	await editor.submit();
	const unknown = tag();
	expect(editor.saved).toBe(false);
	expect(editor.failure).toContain('저장 결과');
	expect(editor.partial).toBe(true);
	commit({ marks: { like: true, note: '새 메모' } });
	await editor.refresh();
	await editor.submit(unknown);
	await editor.submit();
	expect(writes).toHaveLength(2);
	expect(editor.split).toBe(true);
	await editor.submit(tag());
	expect(current()).toEqual({ like: false, reasons: [], note: '새 메모', favorite: true });
	expect(editor.saved).toBe(false);
	await editor.submit();
	expect(current()).toEqual({ like: false, reasons: ['여백'], note: '새 메모', favorite: true });
	expect(editor.saved).toBe(true);
});

it('첫 204 뒤 조회가 실패하면 다시 읽기만 허용하고 보류 중에 읽기 전용으로 바뀌면 쓰지 않는다', async () => {
	const { editor, tag, writes, disconnect, readonly } = await conflict(true);
	disconnect(true);
	await editor.submit(tag());
	expect(editor.readError).toBeTruthy();
	await editor.submit(tag());
	disconnect(false);
	await editor.refresh();
	expect(editor.draft?.marks?.reasons).toEqual(['여백']);
	expect(editor.saved).toBe(false);
	readonly();
	await editor.submit();
	expect(writes).toHaveLength(1);
});

it('204와 재조회 사이에 방향이 바뀌면 저장됨으로 지우지 않고 새 서버 값과 비교한다', async () => {
	const { editor, tag, writes, intervene } = await conflict(true);
	intervene({ marks: { like: false, note: '다시 바뀐 메모' } });
	await editor.submit(tag());
	expect(editor.remote?.tag).toBe(tag());
	expect(editor.draft?.marks?.reasons).toEqual(['여백']);
	expect(editor.saved).toBe(false);
	await editor.submit();
	expect(writes).toHaveLength(1);
	editor.discard();
	expect(editor.base?.value.marks?.note).toBe('다시 바뀐 메모');
	expect(editor.draft).toBeNull();
});

it('메모만 고치면 다른 사람이 고른 방향과 까닭, 즐겨찾기는 그대로 둔다', async () => {
	const { editor, tag, writes, current, commit } = fixture(true);
	await editor.refresh();
	editor.change({ marks: { note: '내 메모' } });
	commit({ marks: { like: false }, favorite: true });
	commit({ marks: { reasons: ['가독성'] } });
	await editor.refresh();
	const base = editor.base?.value;
	const latest = editor.remote?.value;
	if (!base || !latest) throw new Error('초안을 쓴 원문과 충돌한 새 판을 모두 읽어야 합니다.');
	expect(marking(base, editor.draft, latest)).toEqual({
		like: false, reasons: ['가독성'], note: '내 메모', favorite: true
	});
	editor.change(reviseJudgment(base, editor.draft, latest, { note: '내 메모 수정' }));
	await editor.submit(tag());
	expect(writes).toEqual([['"2"', { marks: { note: '내 메모 수정' } }]]);
	expect(current()).toEqual({ like: false, reasons: ['가독성'], note: '내 메모 수정', favorite: true });
	expect(editor.saved).toBe(true);
});

it('메모 초안에 새 서버 방향의 까닭을 더하면 이후에도 그 방향에만 속한다', () => {
	const base = { ...item, marks: { like: true } };
	const other = { ...item, marks: { like: false }, favorite: true };
	const draft = reviseJudgment(base, { marks: { note: '메모' } }, other, { reasons: ['가독성'] });
	expect(marking(base, draft, base)).toEqual({ like: false, reasons: ['가독성'], note: '메모', favorite: false });
	expect(reviseJudgment(base, draft, other, { reasons: [] })).toEqual({ marks: { note: '메모' } });
	expect(reviseJudgment(base, draft, other, { favorite: false })?.favorite).toBe(false);
});

it('먼저 고른 방향에 상대의 판정이 일시적으로 일치해도 메모를 고치면서 잃지 않는다', () => {
	const base = { ...item, marks: { like: true } };
	const chosen = { marks: { like: true, reasons: ['여백'] } };
	const agreed = { ...item, ...chosen };
	const changed = reviseJudgment(base, chosen, agreed, { note: '내 메모' });
	const opposed = { ...item, marks: { like: false } };
	expect(marking(base, changed, opposed)).toEqual({ like: true, reasons: ['여백'], note: '내 메모', favorite: false });
});

it('서버가 판정을 지운 뒤에는 초안의 방향과 까닭을 첫 판정으로 함께 저장한다', async () => {
	const { editor, tag, writes, current, commit } = await conflict(true);
	commit({ marks: { like: null } });
	await editor.refresh();
	expect(editor.split).toBe(false);
	await editor.submit(tag());
	expect(writes).toEqual([['"2"', { marks: { like: true, reasons: ['여백'] } }]]);
	expect(current()).toEqual({ like: true, reasons: ['여백'], note: '다른 메모', favorite: true });
	expect(editor.saved).toBe(true);
});

it('보류 중인 까닭을 지우면 새 방향만 남고 추가 요청을 보내지 않는다', async () => {
	const { editor, tag, writes, current } = await conflict();
	await editor.submit(tag());
	editor.change(null);
	await editor.submit();
	expect(writes).toHaveLength(1);
	expect(current().reasons).toEqual([]);
	expect(editor.partial).toBe(false);
});
