/** 알림, 충돌과 응답 유실이 초안이나 다른 사람의 판정을 지우지 않는지 본다. */
import { expect, it } from 'vitest';
import { createEditor } from './editor.svelte.ts';
import { readTag } from './screen.wire.ts';

/** 파일별 HTTP 경계가 실제로 낸 조건과 본문을 수집한다. */
function fixture() {
	let tag = '"a"';
	let writable = true;
	let result = 204;
	let offline = false;
	const writes: unknown[] = [];
	const editor = createEditor<string, { text: string }>({
		url: '/api/library/statements/first', signal: new AbortController().signal,
		writable: () => writable, saved: () => {}, parse: (value) => typeof value === 'string' ? value : null,
		request: async (_, options) => {
			if (options?.method === 'PUT') {
				writes.push([new Headers(options.headers).get('if-match'), options.body]);
				return result === 204 ? new Response(null, { status: 204 }) : Response.json({ message: '저장 오류' }, { status: result });
			}
			if (offline) throw new Error('연결 끊김');
			return Response.json('글 ' + tag, { headers: { etag: tag } });
		}
	});
	return {
		editor, writes,
		revise: (next: string) => { tag = next; },
		fail: (http: number) => { result = http; },
		disconnect: (value: boolean) => { offline = value; },
		lock: () => { writable = false; }
	};
}

it('바뀐 판을 몇 번 읽어도 원문과 초안을 유지하고 화면에서 승인한 한 판에만 쓴다', async () => {
	const { editor, revise, writes } = fixture();
	await editor.refresh();
	editor.change({ text: '한글' });
	for (let i = 1; i <= 40; ++i) {
		revise('"' + i + '"');
		await editor.refresh();
		await editor.submit();
		await editor.submit('"' + (i - 1) + '"');
		expect(editor.base?.tag).toBe('"a"');
		expect(editor.draft).toEqual({ text: '한글' });
		expect(writes).toEqual([]);
	}
	await Promise.all([editor.submit('"40"'), editor.submit('"40"')]);
	expect(writes).toEqual([['"40"', '{"text":"한글"}']]);
	expect(editor.base?.tag).toBe('"40"');
	expect(editor.draft).toBeNull();
});

it('412 뒤 재조회한 파일은 서버 값을 선택할 때까지 초안을 대체하지 않는다', async () => {
	const { editor, revise, fail, writes } = fixture();
	await editor.refresh();
	editor.change({ text: '내 글' });
	revise('"b"');
	fail(412);
	await editor.submit();
	expect(writes).toEqual([['"a"', '{"text":"내 글"}']]);
	expect(editor.remote?.value).toBe('글 "b"');
	expect(editor.draft?.text).toBe('내 글');
	editor.discard();
	expect(editor.base?.value).toBe('글 "b"');
	expect(editor.draft).toBeNull();
});

it('서버 실패 후 초안과 진단을 남기며 읽기 전용 전환 시 재시도도 보내지 않는다', async () => {
	const { editor, fail, lock, writes } = fixture();
	await editor.refresh();
	editor.change({ text: '남길 글' });
	fail(503);
	await editor.submit();
	expect(editor.failure).toBe('저장 오류');
	lock();
	await editor.submit();
	expect(editor.draft?.text).toBe('남길 글');
	expect(writes).toHaveLength(1);
});

it('204 후 재조회 실패 때 PUT을 반복하지 않고 파일을 다시 읽어 확정한다', async () => {
	const { editor, disconnect, writes } = fixture();
	await editor.refresh();
	editor.change({ text: '수정' });
	disconnect(true);
	await editor.submit();
	expect(editor.readError).toBeTruthy();
	expect(editor.draft).toBeTruthy();
	await editor.submit();
	disconnect(false);
	await editor.refresh();
	expect(writes).toHaveLength(1);
	expect(editor.saved).toBe(true);
	expect(editor.draft).toBeNull();
});

it('조건부 저장에는 파일 하나의 강한 태그만 쓴다', () => {
	for (const value of [null, '*', 'weak', 'W/"a"', '"a", "b"']) expect(readTag(value)).toBeNull();
	expect(readTag('"a"')).toBe('"a"');
});

it.each([true, false])('응답 유실 뒤 새 판과 전송한 칸이 모두 일치할 때만 저장을 확정한다 (%s)', async (same) => {
	let tag = '"first"';
	let value = '처음';
	let puts = 0;
	const editor = createEditor<string, { text: string }>({
		url: '/api/themes/paper', signal: new AbortController().signal,
		writable: () => true, saved: () => {}, parse: (raw) => typeof raw === 'string' ? raw : null,
		confirmed: (actual, draft) => actual === draft.text,
		request: async (_, options) => {
			if (options?.method === 'PUT') {
				puts++;
				tag = '"next"';
				value = same ? '수정' : '다른 글';
				throw new Error('응답 유실');
			}
			return Response.json(value, { headers: { etag: tag } });
		}
	});
	await editor.refresh();
	editor.change({ text: '수정' });
	await editor.submit();
	await editor.refresh();
	expect(editor.saved).toBe(same);
	expect(editor.draft).toEqual(same ? null : { text: '수정' });
	expect(editor.remote?.value).toBe(same ? undefined : '다른 글');
	expect(puts).toBe(1);
});
