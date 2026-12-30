import { describe, expect, it } from 'vitest';
import { NotPresenter, PresenterBootRejected, PresenterDeck, PresenterUnopened } from './boot.model.ts';
import { readBakedPresenter, readPresenterBoot } from './boot.wire.ts';

const BASE = 'https://hub.test/decks/demo/presenter';

const deck = (over: Record<string, unknown> = {}): string =>
	JSON.stringify({
		mode: 'presenter',
		title: '작은 규칙이 만드는 무늬',
		canvas: { w: 1280, h: 720 },
		stops: [
			{ segment: 0, beat: 0, notes: '구간 노트', beatNotes: null },
			{ segment: 0, beat: 1, notes: '구간 노트', beatNotes: '멈춤점 노트' },
			{ segment: 1, beat: 0, notes: null, beatNotes: null }
		],
		frame: '/decks/demo/card',
		...over
	});

const rejectedFields = (text: string): string[] => {
	const read = readPresenterBoot(text, BASE);
	if (!(read instanceof PresenterBootRejected)) throw new Error('거절해야 한다');
	return read.fields.map((f) => f.text);
};

describe('발표자 보기의 부트 값', () => {
	it('썸네일 제목이 있는 도착 화면과 없는 화면을 함께 읽으며 제목의 형식을 확인한다', () => {
		const row = { segment: 0, beat: 0, notes: null, beatNotes: null };
		const read = readPresenterBoot(deck({ stops: [{ ...row, title: '작은 규칙' }, { ...row, beat: 1 }] }), BASE);
		if (!(read instanceof PresenterDeck)) throw new Error('덱을 읽어야 한다');
		expect(read.stops.map((stop) => stop.title?.text)).toEqual(['작은 규칙', undefined]);
		expect(rejectedFields(deck({ stops: [{ ...row, title: 1 }] }))).toEqual(['stops.0']);
	});

	it('덱을 연 부트 값에서 제목, 캔버스, 정지 자리마다의 노트, 같은 출처의 덱 카드 주소를 읽는다', () => {
		const read = readPresenterBoot(deck(), BASE);
		if (!(read instanceof PresenterDeck)) throw new Error('덱을 읽어야 한다');
		expect(read.title.text).toBe('작은 규칙이 만드는 무늬');
		expect([read.canvas.w, read.canvas.h]).toEqual([1280, 720]);
		expect(read.frame.href).toBe('https://hub.test/decks/demo/card');
		expect(read.requestPictures).toBeNull();
		expect(read.stops.map((s) => [s.segment.value, s.beat.value, s.notes?.text ?? null, s.beatNotes?.text ?? null])).toEqual([
			[0, 0, '구간 노트', null],
			[0, 1, '구간 노트', '멈춤점 노트'],
			[1, 0, null, null]
		]);
	});

	it('서명한 문서의 요청 그림은 구간 이름으로만 읽고, 서명이나 표가 잘못되면 거절한다', () => {
		const picture = 'a'.repeat(64);
		const signed = { tag: '"' + 'b'.repeat(64) + '"', screen: 'c'.repeat(64) };
		const requestPictures = { constructor: picture };
		const read = readPresenterBoot(deck({ ...signed, requestPictures }), BASE);
		if (!(read instanceof PresenterDeck)) throw new Error('덱을 읽어야 한다');
		expect(read.requestPictures?.get('constructor')).toBe(picture);
		expect(read.requestPictures?.get('toString')).toBeUndefined();
		for (const bad of [[], null, { '': picture }, { good: picture, other: picture.toUpperCase() }]) {
			expect(rejectedFields(deck({ ...signed, requestPictures: bad }))).toEqual(['requestPictures']);
		}
		expect(rejectedFields(deck({ requestPictures }))).toEqual(['requestPictures']);
		expect(readBakedPresenter({
			title: '작은 규칙', canvas: { w: 1280, h: 720 }, stops: [], requestPictures
		}, BASE)).toBeInstanceOf(PresenterBootRejected);
	});

	it('그림의 주소 틀은 같은 출처의 경로와 자리 번호가 들어갈 곳 하나를 갖고, 없으면 그림이 없다', () => {
		const read = readPresenterBoot(deck({ pictures: '/w/a%20b/decks/demo/thumbnails/{at}?generation=1a&comparison=2b' }), BASE);
		if (!(read instanceof PresenterDeck)) throw new Error('덱을 읽어야 한다');
		expect(read.pictures?.of(12)).toBe('https://hub.test/w/a%20b/decks/demo/thumbnails/12?generation=1a&comparison=2b');
		const without = readPresenterBoot(deck(), BASE);
		expect(without instanceof PresenterDeck && without.pictures).toBeNull();
		for (const pictures of ['https://elsewhere.test/{at}', '//elsewhere.test/{at}', '/no-place', '/{at}/{at}', null]) {
			expect(rejectedFields(deck({ pictures }))).toEqual(['pictures']);
		}
	});

	it('구운 덱의 값에는 그림 주소를 받지 않는다', () => {
		const read = readBakedPresenter({ title: '덱', canvas: { w: 1280, h: 720 }, stops: [], pictures: '/x/{at}' }, 'file:///deck.html');
		expect(read instanceof PresenterBootRejected && read.fields.map((f) => f.text)).toEqual(['pictures']);
		const plain = readBakedPresenter({ title: '덱', canvas: { w: 1280, h: 720 }, stops: [] }, 'file:///deck.html');
		expect(plain instanceof PresenterDeck && plain.pictures).toBeNull();
	});

	it('글꼴 한도는 받기만 한다', () => {
		expect(readPresenterBoot(deck({ fontTimeoutMs: 3000 }), BASE)).toBeInstanceOf(PresenterDeck);
	});

	it('부트 값이 없거나, JSON 이 아니거나, 다른 모드면 발표자 보기 문서가 아니다', () => {
		expect(readPresenterBoot(null, BASE)).toBeInstanceOf(NotPresenter);
		expect(readPresenterBoot('{', BASE)).toBeInstanceOf(NotPresenter);
		expect(readPresenterBoot(JSON.stringify({ mode: 'present', errors: [] }), BASE)).toBeInstanceOf(NotPresenter);
		expect(readPresenterBoot('[]', BASE)).toBeInstanceOf(NotPresenter);
	});

	it('열지 못한 덱의 부트 값은 찾은 것을 모두 담는다', () => {
		const read = readPresenterBoot(
			JSON.stringify({
				mode: 'presenter',
				errors: [
					{ rule: 'deck-shape', path: 'title', message: '제목이 없다' },
					{ rule: 'deck-shape', path: 'canvas', message: '캔버스가 틀렸다' }
				]
			}),
			BASE
		);
		if (!(read instanceof PresenterUnopened)) throw new Error('열지 못한 덱이어야 한다');
		expect(read.issues.map((i) => i.path.text)).toEqual(['title', 'canvas']);
	});

	it('찾은 것이 없는 오류 목록과 모르는 열쇠는 거절한다', () => {
		expect(rejectedFields(JSON.stringify({ mode: 'presenter', errors: [] }))).toEqual(['errors']);
		expect(rejectedFields(deck({ extra: 1 }))).toEqual(['extra']);
	});

	it('틀린 칸을 모두 담아 거절한다: 빈 제목, 모르는 캔버스, 다른 출처나 경로가 아닌 덱 카드 주소, 꼴이 틀린 정지 자리', () => {
		expect(
			rejectedFields(
				deck({
					title: ' ',
					canvas: { w: 1920, h: 1080 },
					frame: 'https://elsewhere.test/decks/demo/card',
					stops: [{ segment: 0, beat: 0, notes: '', beatNotes: null }, { segment: -1, beat: 0, notes: null, beatNotes: null }, { segment: 0 }]
				})
			).sort()
		).toEqual(['canvas', 'frame', 'stops.0', 'stops.1', 'stops.2', 'title'].sort());
		expect(rejectedFields(deck({ frame: '//elsewhere.test/card' }))).toEqual(['frame']);
		expect(rejectedFields(deck({ stops: 'none' }))).toEqual(['stops']);
	});

	it('빠진 칸도 틀린 칸이다', () => {
		const text = JSON.stringify({ mode: 'presenter', title: '덱', canvas: { w: 1280, h: 800 }, stops: [] });
		expect(rejectedFields(text)).toEqual(['frame']);
	});
});
