import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { askText, openRequests, slideRequests } from './ask.client.ts';
import { showAskAgent } from './ask-harness.svelte.ts';
import type { RequestRow } from './request.client.ts';
import { requestPath, type RequestTargetJson } from './request.wire.ts';

const idOf = (n: number) => '467dbaed-428b-4d02-82e5-65276f8ddb' + String(n).padStart(2, '0');
function row(n: number, deck: string | null, target: RequestTargetJson, text: string, more: Partial<RequestRow> = {}): RequestRow {
	const id = idOf(n);
	const file = requestPath(deck, id);
	if (!file) throw new Error('잘못된 파일 이름');
	return { workspace: null, deck, file, id, raw: '', etag: '', issues: [], request: { id, at: `2026-12-22T00:00:${String(n).padStart(2, '0')}Z`, text, target, status: 'open' }, ...more };
}
const board = row(1, 'demo', { segment: 'board', beat: 0.4 }, '격자 가운데를\n짚어 주세요.', { place: { deck: '작은 규칙', name: '규칙', number: 1, beat: 2 } });
const reading = row(2, null, { set: 'reading' }, '읽는 순서를 정리해 주세요.', { place: { name: '무늬 읽기' } });

describe('에이전트에게 보낼 말', () => {
	it('라이브면 요청마다 자리와 글의 첫 줄, 읽을 명령을 먼저 남긴 것부터 적는다', () => {
		expect(askText(null, [reading, board])).toBe([
			'라이브의 열린 요청 2개를 처리하고, 요청마다 hub request reply 명령으로 답을 남겨 주세요.',
			'1. 덱 · 작은 규칙 · 1번 규칙 · 3번째 장면: 격자 가운데를',
			`   hub request show ${idOf(1)} --deck demo`,
			'2. 참고 · 묶음 · 무늬 읽기: 읽는 순서를 정리해 주세요.',
			`   hub request show ${idOf(2)}`,
			'요청은 내용 저장소의 라이브 폴더에서 읽고 답합니다. 고친 뒤에는 라이브에 합치기 전에 확인할 화면 주소를 알려 주세요.'
		].join('\n'));
	});

	it('실험이면 그 이름과 작업 사본을 받을 명령을 적는다', () => {
		const text = askText('paper', [reading]);
		expect(text).toContain('실험 paper의 열린 요청 1개를 처리하고,');
		expect(text).toContain('요청은 hub try paper 명령으로 받은 폴더에서 읽고 답합니다.');
		expect(text).not.toContain('라이브 폴더');
	});

	it('다시 연 요청은 더 필요한 점을, 긴 글은 앞부분만 적고, 많으면 나머지를 목록 명령으로 넘긴다', () => {
		const again = row(3, 'demo', { segment: 'board' }, '처음 글\n\n[이전 답]\n고쳤습니다.\n\n[더 필요한 점]\n선을 더 굵게 해 주세요.');
		expect(askText(null, [again])).toContain(': 선을 더 굵게 해 주세요.\n');
		expect(askText(null, [row(4, null, { set: 'a' }, '가'.repeat(81))])).toContain(': ' + '가'.repeat(80) + '…\n');
		const many = Array.from({ length: 12 }, (_, i) => row(i + 10, null, { set: 'a' }, '글 ' + i));
		const lines = askText(null, many).split('\n');
		expect(lines[0]).toContain('열린 요청 12개');
		expect(lines.filter((line) => line.includes('hub request show'))).toHaveLength(10);
		expect(lines.at(-2)).toBe('나머지 2개는 hub request list 명령으로 봅니다.');
	});

	it('이미 시작했거나 끝난 요청과 읽을 수 없는 파일은 보낼 말에 넣지 않는다', () => {
		const kept = { id: idOf(1), at: '2026-12-22T00:00:01Z', text: '격자 가운데를 짚어 주세요.', target: { segment: 'board' } };
		const doing: RequestRow = { ...board, request: { ...kept, status: 'doing' } };
		const done: RequestRow = { ...board, request: { ...kept, status: 'done', reply: '짚었습니다.' } };
		expect(openRequests([doing, done, { ...board, id: null, request: null }, reading], null)).toEqual([reading]);
	});

	it('같은 파일과 번호의 실험 요청이 있어도 작업 공간의 열린 요청만 건수와 문구에 넣는다', () => {
		const experiment = row(2, null, { set: 'reading' }, '실험의 묶음', { workspace: 'paper' });
		const rows = [board, experiment, reading];
		expect(openRequests(rows, null)).toEqual([board, reading]);
		expect(openRequests(rows, 'paper')).toEqual([experiment]);
		const text = askText('paper', openRequests(rows, 'paper'));
		expect(text).toContain('실험 paper의 열린 요청 1개');
		expect(text).toContain('실험의 묶음');
		expect(text).not.toContain('읽는 순서');
		expect(text).not.toContain('--deck');
	});

	it('거절된 문구를 그대로 선택하고 다시 복사한다. 닫힌 창의 늦은 응답과 바뀐 판은 쓰지 않는다', async () => {
		const late = Promise.withResolvers<void>();
		const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined).mockReturnValueOnce(late.promise)
			.mockRejectedValueOnce(new Error('허용하지 않음'));
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		onTestFinished(() => { Reflect.deleteProperty(navigator, 'clipboard'); });
		const initial = { workspace: null, open: [reading, board], current: reading, disabled: false };
		const { close, show } = showAskAgent(initial);
		onTestFinished(close);
		const dialog = () => document.querySelector('[role=dialog]');
		const closed = () => vi.waitFor(() => expect(dialog()).toBeNull());
		const press = async (name: string) => {
			const button = [...document.querySelectorAll('button')].find((node) => node.textContent?.trim() === name);
			if (!button) throw new Error('단추를 찾지 못함 ' + name);
			button.click();
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		};
		expect(writeText).not.toHaveBeenCalled();
		await press('이 요청만 복사');
		expect(writeText).toHaveBeenLastCalledWith(askText(null, [reading]));
		await press('닫기');
		await closed();
		await press('이 요청만 복사');
		late.resolve();
		await late.promise;
		expect(dialog()?.textContent).toContain('직접 복사해 주세요.');
		await press('문구 전체 선택');
		const field = dialog()?.querySelector('textarea');
		expect(field?.value).toBe(askText(null, [reading]));
		expect(field?.readOnly).toBe(true);
		expect([field?.selectionStart, field?.selectionEnd]).toEqual([0, field?.value.length]);
		await show({ ...initial, disabled: true });
		expect(dialog()?.querySelector('textarea')).toBe(field);
		expect([field?.selectionStart, field?.selectionEnd]).toEqual([0, field?.value.length]);
		await press('다시 복사');
		expect(writeText).toHaveBeenCalledTimes(2);
		const named = { ...reading, place: { name: '새 이름' } };
		await show({ ...initial, current: named, open: [named, board] });
		expect([field?.selectionStart, field?.selectionEnd]).toEqual([0, field?.value.length]);
		await press('다시 복사');
		expect(writeText).toHaveBeenLastCalledWith(askText(null, [reading]));
		expect(dialog()?.textContent).toContain('에이전트 대화에 붙여 넣어 주세요.');
		await press('닫기');
		await closed();
		await press('열린 요청 전체 2건 복사');
		expect(writeText).toHaveBeenLastCalledWith(askText(null, [named, board]));
		await show({ ...initial, disabled: true });
		expect(dialog()?.querySelector('textarea')?.value).toBe(askText(null, [named, board]));
		await show({ ...initial, open: [reading, { ...board, etag: 'new' }] });
		await closed();
		await show({ ...initial, disabled: true });
		await press('열린 요청 전체 2건 복사');
		expect(dialog()).toBeNull();
		expect(writeText).toHaveBeenCalledTimes(4);
		const paper = [reading, board].map((item) => ({ ...item, workspace: 'paper' }));
		// 거두거나 다른 작업 공간으로 떠나면 파일의 태그가 그대로여도 이전 문구를 닫는다.
		for (const next of [{ ...initial, open: [reading] }, { workspace: 'paper', current: paper[0], open: paper }]) {
			await show(initial);
			await press('열린 요청 전체 2건 복사');
			expect(dialog()?.querySelector('textarea')?.value).toBe(askText(null, initial.open));
			await show(next);
			await closed();
		}
	});
});

describe('발표 화면에 싣는 것', () => {
	it('라이브면 요청을 받는 곳과, 실험에서 고치고 그 주소로 답하라는 말을 싣는다', () => {
		const { ask, ...places } = slideRequests('demo');
		expect(places).toEqual({ url: '/api/requests', deck: 'demo', events: '/events' });
		expect(ask).toContain('hub request wait --deck demo --take');
		expect(ask).toContain('--timeout을 실행 제한보다 충분히 짧게');
		expect(ask).toContain('hub request reply demo <요청 id> --status doing');
		expect(ask).toContain("hub request reply demo <요청 id> --revision <받은 요청 판> --reply '바꾼 것'");
		expect(ask).toContain('라이브 덱은 실험에서 고치고, 첫 답에 그 실험의 발표 화면 주소를 적습니다. 그다음부터는 그 실험의 폴더에서 기다립니다.');
		// 요청자가 실험으로 옮기기 전까지 라이브에 남긴 요청이 받는 사람 없이 남지 않는다
		expect(ask).toContain('실험에 첫 요청을 남길 때까지는 1번에 --timeout 2를 붙입니다. 기다리기 전마다 라이브 폴더에서 hub request list --deck demo 명령을 실행하고');
		expect(ask).toContain('실험에서 첫 요청을 받으면 라이브를 한 번 더 확인하고, 그다음부터는 실험에서만 기다립니다.');
	});

	it('실험이면 그 실험의 주소와 작업 사본을 받을 명령을 싣는다', () => {
		const { ask, ...places } = slideRequests('demo', 'paper');
		expect(places).toEqual({ url: '/api/w/paper/requests', deck: 'demo', events: '/w/paper/events' });
		expect(ask).toContain('hub try paper 명령으로 받은 폴더에서 실행합니다.');
		expect(ask).not.toContain('라이브');
	});
});
