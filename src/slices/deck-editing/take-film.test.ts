/** 고르기 화면이 버전마다 트는 덱과, 단계 수가 다른 버전을 나란히 넘기는 자리. */
import { describe, expect, it } from 'vitest';
import type { DeckJson, KeptTakeJson, SegmentJson } from './format.wire.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { beyond, createFilms, placeOf, type Film } from './take-film.client.ts';
import { useTakes } from './takes.client.ts';

const broken = 'b'.repeat(40);
const files = { js: '', css: [] };
const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, commit: 'c'.repeat(40), scenes: { board: files },
	failedPins: [{ name: `board@${broken}`, message: '그 커밋의 장면을 짓지 못했습니다.' }], sceneMetas: { scenes: [] }
};
const look = (title: string, steps: number) => ({
	scene: 'board', sceneVersion: 1, seed: 1, props: { title }, beats: Array.from({ length: steps }, (_, at) => ({ at: (at + 1) / steps }))
});
const kept = (id: string, steps: number, over: Partial<KeptTakeJson> = {}): KeptTakeJson => ({ id, name: id, ...look(id, steps), ...over });
/** a 와 b 는 지금 것끼리, 긴 것끼리 짝이다. b 의 마지막 버전은 지금 그릴 수 없다 */
const deck: DeckJson = {
	v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		{ id: 'a', ...look('첫째', 1), takes: [{ id: 'a-now', name: '지금 것', pair: 'n', use: true }, kept('a-long', 3, { pair: 'p' })] },
		{ id: 'b', ...look('둘째', 2), notes: '말할 것', takes: [
			{ id: 'b-now', name: '지금 것', pair: 'n', use: true }, kept('b-long', 4, { pair: 'p' }), kept('b-lost', 1, { at: broken })
		] },
		{ id: 'c', ...look('셋째', 1) }
	]
};
const [a, b, c] = deck.segments;
/** 어느 플레이어가 어느 덱을 트는지 */
const playing = ({ key, reel }: Film) => [key, reel];
const titles = (made: DeckJson | null) => made?.segments.map(({ props }) => props.title);
const code = { sceneOf: ({ scene }: { scene: string }) => scene, commit: null };
/** 쓰는 버전을 바꾼 뒤의 화면 */
const using = (segment: SegmentJson, take: string) => {
	const segments = useTakes(deck.segments, segment.id, take, code);
	if ('refused' in segments) throw new Error('바꿀 수 없다');
	return { deck: { ...deck, segments }, generation };
};

describe('버전마다 트는 덱', () => {
	it('짝까지 그 버전으로 바꾼 덱 전체이고 다른 버전의 글은 들지 않는다', () => {
		const films = createFilms()({ deck, generation }, b);
		expect(films.map(({ id, first, beats, stops }) => [id, first, beats, stops])).toEqual([['b-now', 2, 2, 7], ['b-long', 4, 4, 11], ['b-lost', 0, 0, 0]]);
		expect(films.map((film) => titles(film.deck))).toEqual([['첫째', '둘째', '셋째'], ['a-long', 'b-long', '셋째'], undefined]);
		expect(films[1].deck?.segments.some((row) => 'takes' in row)).toBe(false);
		expect(films.map(({ why }) => why)).toEqual([null, null, '지금 그릴 수 없습니다. 그 커밋의 장면을 짓지 못했습니다.']);
	});

	it('버전이 없는 슬라이드는 지금 덱 하나다', () => {
		expect(createFilms()({ deck, generation }, c)).toMatchObject([{ id: '', take: null, why: null, first: 5, beats: 1, stops: 7 }]);
	});

	it('스스로 넘어가지 않게 한다. 나머지는 그대로다', () => {
		const auto = { ...deck, segments: [{ ...c, beats: [{ at: 0.5, dur: 300, auto: 900 }, { at: 1 }] }] };
		expect(createFilms()({ deck: auto, generation }, auto.segments[0])[0].deck?.segments).toEqual([{ ...c, beats: [{ at: 0.5, dur: 300 }, { at: 1 }] }]);
	});

	it('쓰는 것을 바꾸거나 이웃 슬라이드로 가도 내용이 같은 덱은 같은 플레이어가 같은 값으로 이어서 튼다', () => {
		const make = createFilms();
		const [now, long] = make({ deck, generation }, b);
		const [old, used] = make(using(b, 'b-long'), using(b, 'b-long').deck.segments[1]);
		expect([old, used].map(playing)).toEqual([now, long].map(playing));
		expect([old.deck, used.deck]).toEqual([now.deck, long.deck]);
		expect(used.deck).toBe(long.deck);
		const [next] = make(using(b, 'b-long'), c);
		expect(playing(next)).toEqual(playing(long));
		expect(next.deck).toBe(long.deck);
	});

	it('내용이 다른 덱은 남는 플레이어가 이어받고, 모자랄 때만 새 플레이어를 쓴다. 덱의 이름은 늘 새것이다', () => {
		const make = createFilms();
		const [one] = make({ deck, generation }, c);
		// c 에서 틀던 덱은 b 의 지금 버전과 같다.
		const [now, long] = make({ deck, generation }, b);
		expect(playing(now)).toEqual(playing(one));
		expect(long.key).not.toBe(now.key);
		const edited = { ...deck, segments: [a, b, { ...c, props: { title: '고친 셋째' } }] };
		const [first, second] = make({ deck: edited, generation }, b);
		expect([first.key, second.key]).toEqual([now.key, long.key]);
		expect(new Set([now, long, first, second].map(({ reel }) => reel)).size).toBe(4);
		expect(make({ deck, generation }, a).map(({ key }) => key)).toEqual([now.key, long.key]);
	});

	it('남긴 모습을 아직 고치지 않아 두 버전이 같아도 플레이어는 서로 다르고, 다시 만들면 그대로다', () => {
		const make = createFilms();
		const same = { ...c, takes: [kept('c-kept', 1, { props: { title: '셋째' } }), { id: 'c-now', name: '버전 2', use: true as const }] };
		const twin = { deck: { ...deck, segments: [a, b, same] }, generation };
		const [first, second] = make(twin, same);
		expect(second.deck).toEqual(first.deck);
		expect(second.key).not.toBe(first.key);
		expect(make(twin, same).map(playing)).toEqual([first, second].map(playing));
	});
});

describe('단계와 덱의 자리', () => {
	const [short, long, lost] = createFilms()({ deck, generation }, b);

	it('단계가 적은 버전은 마지막 단계에서 기다리고, 앞뒤 슬라이드로 함께 나간다', () => {
		expect([-2, -1, 0, 1, 2, 3, 4, 5, 6].map((step) => placeOf(short, step, 4))).toEqual([0, 1, 2, 3, 4, 4, 4, 5, 6]);
		expect([-1, 0, 4, 5].map((step) => placeOf(long, step, 4))).toEqual([3, 4, 8, 9]);
		expect([-9, 99].map((step) => placeOf(short, step, 4))).toEqual([0, 6]);
	});

	it('덱의 처음과 끝에서 멈춘다. 그릴 수 없는 버전은 넘기지 않는다', () => {
		expect([beyond(short, -2, 4, -1), beyond(short, -1, 4, -1), beyond(short, 5, 4, 1), beyond(short, 6, 4, 1)]).toEqual([false, true, true, false]);
		expect([beyond(lost, 0, 4, 1), beyond(lost, 0, 4, -1)]).toEqual([false, false]);
	});
});
