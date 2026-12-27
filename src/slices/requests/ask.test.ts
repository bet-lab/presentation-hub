import { describe, expect, it } from 'vitest';
import { askText, openRequests, slideRequests } from './ask.client.ts';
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
			'1. 덱 · 작은 규칙 · 1번 규칙 · 3번째 화면: 격자 가운데를',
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
		expect(openRequests([doing, done, { ...board, id: null, request: null }, reading])).toEqual([reading]);
	});
});

describe('발표 화면에 싣는 것', () => {
	it('라이브면 요청을 받는 곳과, 실험에서 고치고 그 주소로 답하라는 말을 싣는다', () => {
		const { ask, ...places } = slideRequests('demo');
		expect(places).toEqual({ url: '/api/requests', deck: 'demo', events: '/events' });
		expect(ask).toContain('hub request wait --deck demo --take');
		expect(ask).toContain("hub request reply demo <요청 id> --reply '바꾼 것'");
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
