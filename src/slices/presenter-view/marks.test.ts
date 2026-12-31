import { afterEach, describe, expect, it, vi } from 'vitest';
import { PresenterBootRejected, PresenterDeck } from './boot.model.ts';
import { readBakedPresenter, readPresenterBoot } from './boot.wire.ts';
import { markedAt, markScope, markTarget, newMark, openMarks } from './marks.client.ts';
import { readMark } from './marks.wire.ts';

const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
const scope = { deck: 'book', workspace: null, baked: false, revision: a };
const stops = ['old', 'new'].map((id, segment) => ({
	segment, beat: 0, notes: null, beatNotes: null, anchor: { id, progress: segment / 2 }
}));
const data = { title: '덱', canvas: { w: 1280, h: 720 }, stops };
const read = (raw: object = {}) => {
	const result = readPresenterBoot(JSON.stringify({ ...data, mode: 'presenter', frame: '/decks/book/card?input=' + a, ...raw }), 'https://hub.test');
	if (!(result instanceof PresenterDeck)) throw new Error('덱을 읽지 못했다');
	return result;
};
const place = { at: 1, run: 'practice', spot: { id: 'new', progress: 0.5, from: 0 } };
const mark = () => {
	const target = markTarget(read(), place);
	if (!target) throw new Error('표시할 자리가 없다');
	return newMark(scope, target, 1225.66);
};

afterEach(() => {
	vi.restoreAllMocks();
	localStorage.clear();
});

describe('발표 연습의 자리', () => {
	it('발표 화면에서 확인한 자리와 전환의 시작, 시계와 회차를 보존한다', () => {
		const item = mark();
		expect(item).toMatchObject({
			...scope, elapsedMs: 1226, run: 'practice',
			from: { at: 0, segmentId: 'old', progress: 0 },
			target: { at: 1, segment: 1, segmentId: 'new', beat: 0, progress: 0.5 }
		});
		expect(markedAt(read(), scope, item)).toBe(1);
		expect(readMark(JSON.stringify(item))).toEqual(item);
		expect(markTarget(read(), { ...place, at: 0 })).toBeNull();
		expect(markTarget(read(), { ...place, spot: { id: 'new', progress: 0.4 } })).toBeNull();
		expect(markTarget(read(), { at: 1 })).toBeNull();
		expect(markTarget(read(), null)).toBeNull();
	});

	it('다른 판이거나 같은 번호의 구간·멈춤점이 달라지면 연결하지 않는다', () => {
		const item = mark();
		for (const change of [{ revision: b }, { workspace: 'work' }, { deck: 'other' }, { baked: true }]) {
			expect(markedAt(read(), { ...scope, ...change }, item)).toBeNull();
		}
		for (const anchor of [{ id: 'changed', progress: 0.5 }, { id: 'new', progress: 0.6 }]) {
			expect(markedAt(read({ stops: [stops[0], { ...stops[1], anchor }] }), scope, item)).toBeNull();
		}
		expect(markedAt(read({ stops: stops.slice(0, 1) }), scope, item)).toBeNull();
	});

	it('라이브·작업 공간·구운 파일의 판과 덱을 구분하고 주소나 사본 이름은 넣지 않는다', () => {
		expect(markScope(read())).toEqual(scope);
		const frame = '/w/draft/decks/book/card?copy=private';
		const pictures = '/w/draft/decks/book/thumbnails/{at}?comparison=' + b + '&generation=123';
		expect(markScope(read({ frame, pictures }))).toEqual({ ...scope, workspace: 'draft', revision: b + '/123' });
		const baked = readBakedPresenter({ ...data, baked: { deck: 'book', revision: b } }, 'file:///private/one.html#presenter');
		expect(baked instanceof PresenterDeck && markScope(baked)).toEqual({ ...scope, baked: true, revision: b });
		expect(markScope(read({ frame }))).toBeNull();
	});

	it.each(['', '/w/draft'])('노트만 저장한 뒤 다시 열린 %s 원본의 같은 자리는 이어지고 다른 화면·사본·실험 세대는 갈린다', (base) => {
		const open = (hash: string, screen = a, copy = '', generation = '123') => read({
			tag: '"' + hash + '"', screen,
			frame: base + '/decks/book/card?' + (base ? '' : 'input=' + hash) + copy,
			pictures: base + '/decks/book/thumbnails/{at}?comparison=' + hash + '&generation=' + generation
		});
		const before = markScope(open(a));
		const after = markScope(open(b));
		if (!before || !after) throw new Error('원본 판을 읽지 못했다.');
		const item = { ...mark(), ...before };
		expect(markedAt(open(b), after, item)).toBe(1);
		expect(markScope(open(b, b))).not.toEqual(before);
		expect(markScope(open(a, a, '&copy=private'))).not.toEqual(before);
		if (base) expect(markScope(open(a, a, '', '124'))).not.toEqual(before);
	});

	it('구간과 판이 빠진 옛 문서를 표시 없이 읽고, 잘못된 정보를 보낸 문서는 거절한다', () => {
		const old = { segment: 0, beat: 0, notes: null, beatNotes: null };
		expect(markTarget(read({ stops: [old] }), { ...place, at: 0 })).toBeNull();
		for (const anchor of [null, {}, { id: '', progress: 1 }, { id: 'a', progress: 2 }, { id: 'a', progress: 0, extra: 1 }]) {
			const raw = { ...data, stops: [{ ...old, anchor }], mode: 'presenter', frame: '/decks/book/card' };
			expect(readPresenterBoot(JSON.stringify(raw), 'https://hub.test')).toBeInstanceOf(PresenterBootRejected);
		}
		for (const baked of [null, {}, { deck: '../book', revision: a }, { deck: 'book', revision: 'file' }]) {
			expect(readBakedPresenter({ ...data, baked }, 'file:///one.html')).toBeInstanceOf(PresenterBootRejected);
		}
	});

	it('형식이 깨진 항목과 알 수 없는 칸은 건너뛴다', () => {
		const item = mark();
		for (const text of ['{', 'null', ...[{ token: 'extra' }, { elapsedMs: -1 }, { id: 0 }, { target: { ...item.target, progress: 2 } }]
			.map((change) => JSON.stringify({ ...item, ...change }))]) expect(readMark(text)).toBeNull();
	});
});

describe('개인 표시 보관', () => {
	it('시작할 때부터 저장소를 열 수 없으면 창에서 추가·편집·삭제한다', () => {
		vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('차단'); });
		const book = openMarks(window, scope);
		expect(book.unreadable()).toBe(true);
		const item = mark();
		book.save(item);
		expect(book.temporary(item)).toBe(true);
		const edited = { ...item, memo: '이 창의 글' };
		expect(book.save(edited, item)).toEqual(edited);
		expect(book.list()).toEqual([edited]);
		expect(book.remove(edited)).toBe(true);
		expect(book.list()).toEqual([]);
		book.close();
	});

	it('창이 각각 추가한 표시는 함께 남고, 다른 창이 수정하거나 지운 기록을 덮지 않는다', () => {
		const one = openMarks(window, scope);
		const two = openMarks(window, scope);
		const first = mark();
		const second = mark();
		one.save(first);
		two.save(second);
		window.dispatchEvent(new StorageEvent('storage', { key: localStorage.key(0) }));
		expect(new Set(two.list())).toEqual(new Set([first, second]));
		const changed = { ...first, memo: '추가한 말' };
		expect(one.save(changed, first)).toEqual(changed);
		expect(two.remove(first)).toBe(false);
		expect(two.save({ ...first, memo: '이전 글' }, first)).toBeNull();
		expect(two.list()).toContainEqual(changed);
		expect(one.remove(changed)).toBe(true);
		expect(two.save(first, changed)).toBeNull();
		expect(two.list()).toEqual([second]);
		one.close();
		two.close();
	});

	it('같은 덱의 과거 판을 열어 볼 수 있고 다른 덱, 작업 공간, 구운 덱은 섞이지 않는다', () => {
		const book = openMarks(window, scope);
		const item = mark();
		book.save(item);
		book.close();
		for (const change of [{ workspace: 'work' }, { deck: 'other' }, { baked: true }, { revision: b }]) {
			const next = openMarks(window, { ...scope, ...change });
			expect(next.list()).toEqual('revision' in change ? [item] : []);
			next.close();
		}
	});

	it('저장할 수 없는 수정은 따로 남기고 삭제가 막힌 원문은 지웠다고 하지 않는다', () => {
		const book = openMarks(window, scope);
		const first = { ...mark(), memo: '기존 글' };
		book.save(first);
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('가득 참'); });
		expect(book.save({ ...first, memo: '' }, first)).toBeNull();
		expect(book.list()).toEqual([first]);
		const next = book.save({ ...first, memo: '떠오른 말' }, first);
		if (!next) throw new Error('창에 보존하지 못했다');
		expect(book.temporary(next)).toBe(true);
		expect(book.list()).toHaveLength(2);
		vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('차단'); });
		expect(book.remove(first)).toBe(false);
		expect(book.remove(next)).toBe(true);
		expect(book.list()).toEqual([first]);
		book.close();
	});
});

it('표시와 전환에 발표 당시 쪽 번호를 남기고 순번은 그대로 쓴다', () => {
	const deck = read({ stops: stops.map(stop => ({ ...stop, page: 11 + stop.segment })) });
	const target = markTarget(deck, place);
	if (!target) throw new Error('표시할 자리가 없다');
	const item = readMark(JSON.stringify(newMark(scope, target, 0)));
	expect(item).toMatchObject({ target: { page: 12, segment: 1 }, from: { page: 11, segment: 0 } });
});
