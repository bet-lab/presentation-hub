import { describe, expect, it } from 'vitest';
import { needsConfirmation, readChanges, readGone, readMessage, type ChangesJson } from './changes.wire.ts';
import { placeSearch, readPlace } from './place.client.ts';
import { askText, causeText, quiet, returnedText, stopName, summaryText, type AskNote } from './change-list.client.ts';

const segment = { id: 'one', scene: 'rule', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [{ at: 0.5 }] };
const side = { number: 3, first: 4, count: 2, segment };
const row = { id: 'one', kind: 'changed', moved: false, causes: ['code'], both: false, behind: false, now: side, next: side };
const deck = {
	id: 'talk', title: '발표', kind: 'changed', canvas: { now: { w: 1280, h: 720 }, next: { w: 1280, h: 720 } },
	settings: [], theme: false, both: false, segments: [row]
};
const body = { live: 'a', head: 'b', base: 'c', tag: '"t"', owner: 'files', blocks: [], built: { now: 'g1', next: '' }, decks: [deck], outside: [], files: ['decks/talk/deck.json'], setup: [] };
const changesOf = (raw: unknown): ChangesJson => {
	const changes = readChanges(raw);
	if (!changes) throw new Error('비교의 꼴이 맞지 않다');
	return changes;
};

describe('서버의 답', () => {
	it('한 덱의 슬라이드 외에 같이 반영할 것이 있거나 삭제·화면에 안 보이는 변경이 있으면 확인한다', () => {
		expect(needsConfirmation(changesOf(body))).toBe(false);
		for (const more of [
			{ files: ['tsconfig.json'], decks: [] },
			{ files: [...body.files, '.gitignore'], setup: ['.gitignore'] },
			{ files: ['scenes/card/Scene.svelte'] },
			{ decks: [deck, { ...deck, id: 'book' }] },
			...[{ kind: 'removed' }, { settings: ['title'] }, { segments: [] },
				...[{ next: null }, { behind: true }, { causes: ['takes'] }].map((item) => ({ segments: [{ ...row, ...item }] }))
			].map((change) => ({ decks: [{ ...deck, ...change }] }))
		]) expect(needsConfirmation(changesOf({ ...body, ...more }))).toBe(true);
	});

	it('화면이 쓰는 칸을 확인하고 구간의 나머지 칸은 그대로 둔다', () => {
		const kept = { ...segment, adjust: [{ at: '/title', size: 52 }], enter: { kind: 'morph', params: { side: 'left' } } };
		const changes = changesOf({ ...body, decks: [{ ...deck, segments: [{ ...row, now: null, next: { ...side, segment: kept } }] }] });
		expect(changes.decks[0].segments[0].next?.segment).toEqual(kept);
		expect(changes.decks[0].segments[0].now).toBeNull();
	});

	it('버전이 달라진 구간을 읽고 버전의 이름만 받는다', () => {
		const takes = [{ id: 'a', name: '버전 1', notes: '남긴 노트' }, { id: 'b', name: '버전 2', use: true }];
		const next = { ...side, segment: { ...segment, takes } };
		const [found] = changesOf({ ...body, decks: [{ ...deck, segments: [{ ...row, causes: ['takes'], next }] }] }).decks[0].segments;
		expect(found.next?.segment.takes).toEqual([{ id: 'a', name: '버전 1' }, { id: 'b', name: '버전 2', use: true }]);
		expect([causeText(found), quiet(found)]).toEqual(['바뀐 슬라이드 · 버전', false]);
	});

	it('꼴이 틀린 답은 읽지 않는다', () => {
		for (const wrong of [null, {}, { ...body, tag: undefined }, { ...body, built: undefined }, { ...body, decks: [{ ...deck, segments: [{ ...row, kind: 'other' }] }] }]) {
			expect(readChanges(wrong)).toBeNull();
		}
	});

	it('거절한 까닭과 갈 곳 없는 구간을 읽는다', () => {
		expect(readMessage({ message: '막혔습니다.' })).toBe('막혔습니다.');
		expect(readMessage({ message: 3 })).toBe('');
		expect(readGone({ message: '', gone: [{ deck: 'talk', segment: 'one' }] })).toEqual([{ deck: 'talk', segment: 'one' }]);
		expect(readGone({ message: '' })).toEqual([]);
	});
});

describe('목록의 말', () => {
	const [changed] = changesOf(body).decks[0].segments;

	it('까닭이 장면 코드뿐인 구간만 그림을 견준다. 라이브에서도 고쳤으면 견주지 않는다', () => {
		expect(quiet(changed)).toBe(true);
		for (const more of [{ causes: ['code', 'props'] }, { causes: [] }, { both: true }, { behind: true }, { moved: true }, { now: null }]) {
			expect(quiet(changesOf({ ...body, decks: [{ ...deck, segments: [{ ...row, ...more }] }] }).decks[0].segments[0])).toBe(false);
		}
	});

	it('구간의 종류와 까닭을 적는다', () => {
		const of = (more: object) => causeText(changesOf({ ...body, decks: [{ ...deck, segments: [{ ...row, ...more }] }] }).decks[0].segments[0]);
		expect(of({})).toBe('바뀐 슬라이드 · 컴포넌트');
		expect(of({ moved: true, causes: ['props', 'adjust'] })).toBe('바뀐 슬라이드 · 순서 바뀜 · 내용, 글자·위치');
		expect(of({ kind: 'moved', moved: true, causes: [] })).toBe('옮긴 슬라이드');
		expect(of({ kind: 'added', now: null, causes: [] })).toBe('새 슬라이드');
		expect(of({ kind: 'removed', next: null, causes: [] })).toBe('삭제한 슬라이드');
	});

	it('견주는 동안과 접은 뒤의 요약을 적는다', () => {
		const text = (more: object) => summaryText({ kind: 'changed', total: 0, folded: 0, looked: 0, doubtful: 0, settings: 0, ...more });
		expect(text({ total: 6, looked: 2, doubtful: 4 })).toBe('슬라이드 6장이 바뀌었습니다. 화면 비교 중 2/4');
		expect(text({ total: 6, folded: 3, looked: 4, doubtful: 4 })).toBe('슬라이드 6장이 바뀌었습니다. 그 가운데 3장은 멈춘 장면이 같습니다.');
		expect(text({ total: 3, folded: 3, looked: 3, doubtful: 3 })).toBe('슬라이드 3장의 컴포넌트가 바뀌었고 멈춘 장면은 모두 같습니다.');
		expect(text({ total: 2, settings: 1 })).toBe('슬라이드 2장이 바뀌었습니다. 덱 설정도 1개 바뀌었습니다.');
		expect(text({ settings: 2 })).toBe('덱 설정 2개가 바뀌었습니다.');
		expect(text({})).toBe('바뀐 슬라이드가 없습니다.');
		expect(text({ kind: 'added', total: 4 })).toBe('새 덱입니다. 슬라이드 4장이 있습니다.');
		expect(text({ kind: 'removed', total: 4 })).toBe('실험에서 삭제한 덱입니다. 슬라이드 4장이 라이브에서 사라집니다.');
	});

	it('정지 자리는 첫 장면부터 몇 번째 장면인지로 부른다', () => {
		expect([0, 1, 2].map(stopName)).toEqual(['첫 장면', '2번째 장면', '3번째 장면']);
	});
});

it('보던 자리를 주소에 적고 다시 읽는다. 틀린 자리는 덱의 처음으로 본다', () => {
	const place = { deck: 'talk', segment: '한 줄&둘', stop: 2 };
	expect(placeSearch(place)).toBe('?deck=talk&segment=%ED%95%9C+%EC%A4%84%26%EB%91%98&beat=2');
	expect(readPlace(placeSearch(place))).toEqual(place);
	for (const beat of ['-1', '1.5', 'x', '', '1e3']) expect(readPlace('?segment=a&beat=' + beat)).toEqual({ deck: '', segment: 'a', stop: 0 });
});

describe('에이전트에게 부탁할 글', () => {
	const note: AskNote = { deck: 'talk', segment: 'one', number: 3, title: '제목', stop: 1, text: '글자를 키워 주세요.\n두 줄로.' };

	it('돌려보낸 뒤에는 남긴 요청을 읽으라고 적는다', () => {
		expect(returnedText('new-look', [note, { ...note, stop: 0, text: '빼 주세요.' }])).toBe([
			'실험 new-look에서 고칠 점 2개를 요청으로 남겼습니다. 읽고 고친 뒤 비교 화면 주소를 다시 알려 주세요.',
			'1. talk 덱 3번 슬라이드 「제목」(one) 2번째 장면', '   글자를 키워 주세요.', '   두 줄로.',
			'2. talk 덱 3번 슬라이드 「제목」(one)', '   빼 주세요.'
		].join('\n'));
	});

	it('보내기 전에는 막힌 까닭과 적은 글을, 없으면 보고 있는 자리를 적는다', () => {
		const head = '실험 new-look의 비교 화면을 보고 있습니다.';
		const last = '고친 뒤 비교 화면 주소를 다시 알려 주세요.';
		expect(askText('new-look', { blocks: ['막혔습니다.'], notes: [], here: note })).toBe([
			head, '라이브에 합칠 수 없는 까닭입니다.', '- 막혔습니다.', last, '', '보고 있는 장면: talk 덱 3번 슬라이드 「제목」(one) 2번째 장면'
		].join('\n'));
		expect(askText('new-look', { blocks: [], notes: [note], here: note })).toBe([
			head, '고칠 점 1개입니다.', '1. talk 덱 3번 슬라이드 「제목」(one) 2번째 장면', '   글자를 키워 주세요.', '   두 줄로.', last
		].join('\n'));
	});
});
