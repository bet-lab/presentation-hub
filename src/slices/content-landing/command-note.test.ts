/** 노트 대기열은 덱과 명령을 명시해야 하며 답에는 선택한 글과 기존 글자 칸의 제안만 담는다. */
import { expect, it } from 'vitest';
import { describeNote, noteOptions, noteProposal } from './command-note.server.ts';
import { parseNoteRequestCommand, readNoteResponse, type NoteRequest } from './command-note.wire.ts';

const id = '14901bed-10d1-45a3-9dfd-1fb2a3827302';
const here = { root: '/work', branch: 'main', repository: 'c'.repeat(64), deck: 'demo' };
const target = { segment: 1, beat: 2, field: 'beatNotes', start: 2, end: 4, scope: 'both', prompt: '질문으로 줄여 주세요.' } as const;
const item: NoteRequest = {
	...target, id, state: 'doing', revision: 2, title: '두 번째', source: '이 😀 문장', props: { title: '두 번째' },
	stale: false, tag: '"' + 'a'.repeat(64) + '"'
};
const deck = ['--notes', '--deck', 'demo'];

it('덱을 명시한 개인 요청만 기다리거나 읽고, 지목한 한 건만 받을 수 있다', () => {
	expect(noteOptions('wait', deck)).toMatchObject({ action: 'peek', minutes: 9, deck: 'demo' });
	expect(noteOptions('wait', ['--server', 'http://127.0.0.1', ...deck, '--timeout', '60', '--take', '--id', id, '--json']))
		.toMatchObject({ server: 'http://127.0.0.1', action: 'take', minutes: 60, id, json: true });
	expect(noteOptions('show', [id, ...deck])).toMatchObject({ action: 'show', id });
	for (const args of [['--notes'], ['--deck', 'demo'], [...deck, '--take', '--take'], [...deck, '--id', 'no'],
		...['0', '61', '1.2'].map((s) => [...deck, '--timeout', s])]) expect(noteOptions('wait', args)).toBeNull();
	expect(noteOptions('show', [id, ...deck, '--take'])).toBeNull();
	expect(noteOptions('list', deck)).toBeNull();
});

it('답은 받은 요청 판과 표준 입력을 요구하고 공동 요청 옵션과 섞을 수 없다', () => {
	const args = ['demo', id, '--notes', '--revision', '2', '--stdin'];
	expect(noteOptions('reply', args)).toMatchObject({ action: 'reply', deck: 'demo', revision: 2, id });
	for (const invalid of ['0', '-1', '1.5', '2e3', '9007199254740992']) expect(noteOptions('reply', args.with(4, invalid))).toBeNull();
	for (const extra of [['--status', 'doing'], ['--reply', '내용'], ['--library'], ['--stdin']]) {
		expect(noteOptions('reply', args.concat(extra))).toBeNull();
	}
	expect(noteOptions('reply', args.slice(0, -1))).toBeNull();
});

it('표준 입력에서 공백·빈 교체문은 보존하고, 이유 누락·중복 키·위험한 키·깨진 문자열을 거절한다', () => {
	for (const proposal of [{ note: '', reason: '중복' }, { props: { title: ' 글\n' }, reason: '제목' }]) {
		expect(noteProposal(JSON.stringify(proposal))).toEqual(proposal);
	}
	for (const raw of ['{', '{"reason":"글","note":"A","note":"B"}', '{"reason":"글","props":{"k":"A","k":"B"}}',
		'{"reason":"글","props":{"__proto__":"A"}}', '{"reason":"글","props":{"constructor":"A"}}',
		...[{ note: '글' }, { reason: '제목', props: {} }, { reason: ' ', note: '' }, { reason: '글', note: '\ud800' },
			{ reason: '글', props: { title: { text: '다른 형식' } } }, { reason: '글', note: '한 줄', deck: 'other' }].map((v) => JSON.stringify(v))
	]) expect(noteProposal(raw), raw).toBeNull();
});

it('명령을 JSON으로 주고받아도 대상·판이 유지되며 작업 사본과 무관한 값이나 임의 작성자는 받지 않는다', () => {
	const command = { ...here, action: 'reply', id, revision: 1, proposal: { note: '제안', reason: '간결하게' } };
	for (const bad of [{ deck: '../demo' }, { id: id.replace('-4', '-1') }, { author: '가짜' }, { revision: 0 },
		{ root: '상대' }, { branch: 'other/work' }, { repository: 'fake' }, { action: 'show' }, { action: 'apply' }]) {
		expect(parseNoteRequestCommand({ ...command, ...bad })).toBeNull();
	}
	let seed = 137;
	for (let i = 0; i < 64; i++) {
		seed = (seed * 16807) % 2147483647;
		const value = { ...command, revision: seed, proposal: { reason: '수정', note: String.fromCodePoint(seed % 0xd800) } };
		expect(parseNoteRequestCommand(JSON.parse(JSON.stringify(value))), String(seed)).toEqual(value);
		expect(parseNoteRequestCommand({ ...value, revision: -seed }), String(seed)).toBeNull();
	}
});

it('멈춤점과 UTF-16 선택 범위를 원문과 대조하고 대리쌍을 쪼개거나 범위를 벗어난 선택을 거부한다', () => {
	expect(readNoteResponse({ item })).toEqual({ item });
	expect(readNoteResponse({ item: null })).toEqual({ item: null });
	for (const bad of [{ beat: 0 }, { start: -1 }, { end: 8 }, { end: 3 }, { start: 4 }, { start: 5 }, { tag: '다른 판' }]) {
		expect(readNoteResponse({ item: { ...item, ...bad } })).toBeNull();
	}
});

it('진행 중인 요청의 출력은 문맥과 교체 범위·판을 구분하고, 오래된 요청에는 답하기를 안내하지 않는다', () => {
	const { lines, request } = describeNote({ ...item, prompt: '한 줄\n\u001b[1m' }, 'demo', 'hub', true);
	expect(request).toMatchObject({ selection: '😀', source: item.source, deck: 'demo' });
	expect(lines.join(' ')).not.toContain('\n');
	expect(lines.join(' ')).not.toContain('\u001b');
	expect(lines.join(' ')).toContain('record.md');
	expect(lines.at(-1)).toBe(`hub request reply demo ${id} --notes --revision 2 --stdin`);
	const stale = describeNote({ ...item, start: 0, end: 0, stale: true }, 'demo', 'hub', true);
	expect(stale.request.selection).toBeNull();
	expect(stale.lines.join(' ')).not.toContain('request reply');
});

it('바꿀 글 없이 답할 때에는 질문인지 그대로 둘지 명시하며, 제안에 앞뒤 장의 맥락을 남긴다', () => {
	const context = { before: '처음 던진 질문', after: '다음 장의 답' };
	for (const proposal of [
		{ reason: '그대로 읽어도 됩니다.', outcome: 'unchanged' }, { reason: '누구에게 묻나요?', outcome: 'question' },
		{ reason: '답을 숨깁니다.', context, note: '이유는 뭘까요?' }
	]) {
		expect(noteProposal(JSON.stringify(proposal))).toEqual(proposal);
		expect(readNoteResponse({ item: { ...item, proposal, state: 'reply', segmentId: 'a', progress: 0.5 } })).toBeTruthy();
	}
	for (const bad of [{}, { outcome: 'none' }, { outcome: 'question', note: '' }, { outcome: 'unchanged', props: {} },
		{ context: {}, note: '수정' }, { context: { before: ' ' }, note: '수정' }, { context: { missing: '글' }, note: '수정' }]) {
		expect(noteProposal(JSON.stringify({ reason: '설명', ...bad }))).toBeNull();
	}
});
