/** 고르기 화면의 재생. 어느 슬라이드의 어느 단계에서 어느 버전이 보이는지를, 플레이어가 자리를 다 그렸다고 알리는 때에 맞춰 본다. */
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckJson, KeptTakeJson, SegmentJson } from './format.wire.ts';
import type { EditorView } from './editor.client.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { createTakePlayback } from './take-playback.svelte.ts';
import { useTakes } from './takes.client.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const lost = 'b'.repeat(40);
const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, commit: 'c'.repeat(40), scenes: { board: { js: '', css: [] } },
	failedPins: [{ name: `board@${lost}`, message: '그 커밋의 장면을 짓지 못했습니다.' }], sceneMetas: { scenes: [] }
};
const look = (title: string, steps: number) => ({
	scene: 'board', sceneVersion: 1, seed: 1, props: { title }, beats: Array.from({ length: steps }, (_, at) => ({ at: (at + 1) / steps }))
});
const kept = (id: string, steps: number, over: Partial<KeptTakeJson> = {}): KeptTakeJson => ({ id, name: id, ...look(id, steps), ...over });
/** a·b·c·d. b 와 c 만 버전이 있고 서로 짝이다. b 는 2단계와 4단계, c 는 1단계와 3단계와 그릴 수 없는 것이다 */
const deck: DeckJson = {
	v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		{ id: 'a', ...look('첫째', 1) },
		{ id: 'b', ...look('둘째', 2), takes: [{ id: 'b-now', name: '지금 것', pair: 'n', use: true }, kept('b-long', 4, { pair: 'p' })] },
		{ id: 'c', ...look('셋째', 1), takes: [
			{ id: 'c-now', name: '지금 것', pair: 'n', use: true }, kept('c-long', 3, { pair: 'p' }), kept('c-lost', 5, { at: lost })
		] },
		{ id: 'd', ...look('넷째', 1) }
	]
};
const code = { sceneOf: ({ scene }: { scene: string }) => scene, commit: null };

let end: (() => void) | undefined;
afterEach(() => { end?.(); });

function open(at: string | null = null, big = false) {
	let now = $state.raw(deck);
	const address = $state({ at, big });
	let play!: ReturnType<typeof createTakePlayback>;
	const passed = vi.fn();
	end = $effect.root(() => {
		play = createTakePlayback({ view: () => ({ deck: now, generation }) as EditorView, at: () => address.at, big: () => address.big, passed });
	});
	flushSync();
	const film = (id: string) => {
		const found = play.films.find((row) => row.id === id);
		if (!found) throw new Error(id + ' 버전이 없다');
		return found;
	};
	return {
		play, address, passed, film,
		/** 화면을 손댄 뒤의 모습. 이름이 있으면 그 버전의 플레이어가 자리를 다 그렸다 */
		after(act: () => void, ...drawn: string[]) {
			act();
			flushSync();
			for (const id of drawn) play.arrive(film(id).key, play.placeOf(film(id)));
			flushSync();
			return [play.row?.id, play.step];
		},
		edit(change: (segments: SegmentJson[]) => SegmentJson[]) {
			now = { ...now, segments: change(now.segments) };
			flushSync();
		},
		use(segment: string, take: string) {
			const segments = useTakes(now.segments, segment, take, code);
			if ('refused' in segments) throw new Error('바꿀 수 없다');
			now = { ...now, segments };
			flushSync();
		},
		shown: () => play.films.find(({ key }) => key === play.showing)?.id
	};
}
const idle = () => undefined;

describe('여는 자리', () => {
	it('버전이 없는 구간의 주소면 그 뒤의 버전 있는 슬라이드를, 뒤에도 없으면 마지막 것을 다 펼친 모습으로 연다', () => {
		expect([null, 'a', 'b', 'c', 'd', '없는 구간'].map((at) => {
			const { play } = open(at);
			return [play.row?.id, play.step, play.last, play.used];
		})).toEqual([['b', 4, 4, 'b-now'], ['b', 4, 4, 'b-now'], ['b', 4, 4, 'b-now'], ['c', 3, 3, 'c-now'], ['c', 3, 3, 'c-now'], ['b', 4, 4, 'b-now']]);
	});

	it('버전이 하나도 없는 덱이면 보일 슬라이드가 없다', () => {
		const { play, edit } = open();
		edit((segments) => segments.filter(({ takes }) => !takes));
		expect([play.row, play.films, play.canNext, play.canBack]).toEqual([null, [], false, false]);
	});
});

describe('단계', () => {
	it('나란히 볼 때는 이 슬라이드 안에서만 넘어간다', () => {
		const { play, after } = open('b');
		expect(play.canNext).toBe(false);
		expect(after(() => play.move(1))).toEqual(['b', 4]);
		expect(after(() => play.seek(0))).toEqual(['b', 0]);
		expect(play.canBack).toBe(false);
		expect(after(() => play.move(-1))).toEqual(['b', 0]);
	});

	it('크게 볼 때는 앞 슬라이드에서 들어오고 뒤 슬라이드로 나가는 것까지 넘긴다', () => {
		const { play, after, film } = open('b', true);
		expect(after(() => play.move(1))).toEqual(['b', 5]);
		// b 의 2단계 버전은 자리 2(도착)~4 이고, 그 뒤는 c 의 도착이다.
		expect(play.placeOf(film('b-now'))).toBe(5);
		expect(after(() => { play.seek(0); play.move(-1); })).toEqual(['b', -1]);
		expect(play.placeOf(film('b-now'))).toBe(1);
	});

	it('단계가 가장 많던 버전이 없어지거나 돌아와도 다 펼친 모습이 그대로 다 펼친 모습이다', () => {
		const { play, edit } = open('b');
		const without = (segments: SegmentJson[]) => segments.map((row) => row.id === 'b' ? { ...row, takes: row.takes?.map((take) => take.id === 'b-long' ? kept('b-long', 3, { pair: 'p' }) : take) } : row);
		edit(without);
		expect([play.step, play.last]).toEqual([3, 3]);
		edit(() => deck.segments);
		expect([play.step, play.last]).toEqual([4, 4]);
		play.seek(1);
		edit(without);
		expect([play.step, play.last]).toEqual([1, 3]);
	});

	it('다른 슬라이드로 가면 보던 버전과 단계를 잊고 다 펼친 모습으로 연다', () => {
		const { play, address, after } = open('b', true);
		after(() => { play.look('b-long'); play.seek(1); });
		expect(play.wanted?.id).toBe('b-long');
		expect(after(() => { address.at = 'c'; })).toEqual(['c', 3]);
		expect(play.wanted?.id).toBe('c-now');
	});
});

describe('이어서 보기', () => {
	it('앞 슬라이드의 마지막 모습에서 시작해, 보이는 버전이 모두 그려진 뒤에 한 단계씩 넘기고 끝에서 멈춘다', async () => {
		const { play, after } = open('b');
		expect(after(play.play, 'b-now')).toEqual(['b', -1]);
		await vi.advanceTimersByTimeAsync(5000);
		// 나란히 놓은 다른 버전이 아직이다.
		expect(play.step).toBe(-1);
		for (let step = -1; step < 4; step++) {
			after(idle, 'b-now', 'b-long');
			await vi.advanceTimersByTimeAsync(899);
			expect(play.step).toBe(step);
			await vi.advanceTimersByTimeAsync(1);
			expect(play.step).toBe(step + 1);
		}
		expect(play.playing).toBe(true);
		after(idle, 'b-now', 'b-long');
		expect([play.playing, play.step]).toEqual([false, 4]);
	});

	it('그릴 수 없는 버전은 기다리지 않는다', async () => {
		const { play, after } = open('c');
		after(play.play, 'c-now', 'c-long');
		await vi.advanceTimersByTimeAsync(900);
		expect(play.step).toBe(0);
	});

	it('멈추거나 손으로 넘기면 저절로 넘어가지 않는다', async () => {
		const { play, after } = open('b');
		after(() => play.seek(1));
		after(play.play, 'b-now', 'b-long');
		after(play.play);
		await vi.advanceTimersByTimeAsync(5000);
		expect([play.playing, play.step]).toEqual([false, 1]);
		after(play.play, 'b-now', 'b-long');
		after(() => play.move(1), 'b-now', 'b-long');
		await vi.advanceTimersByTimeAsync(5000);
		expect([play.playing, play.step]).toEqual([false, 2]);
	});

	it('덱의 첫 슬라이드면 도착부터 본다', () => {
		const { play, edit, after } = open('b');
		edit((segments) => segments.slice(1));
		expect(after(play.play)).toEqual(['b', 0]);
	});
});

describe('크게 볼 때의 버전', () => {
	it('고른 버전을 다 그릴 때까지 앞에 보이던 버전을 두고, 다 그리면 바꾼다', () => {
		const { play, after, shown } = open('b', true);
		after(idle, 'b-now');
		after(() => play.flip(1));
		expect([play.wanted?.id, shown()]).toEqual(['b-long', 'b-now']);
		after(idle, 'b-long');
		expect(shown()).toBe('b-long');
		after(() => play.flip(1));
		expect(shown()).toBe('b-now');
	});

	it('그릴 수 없는 버전은 건너뛰고, 보던 버전을 쓰기 시작해도 플레이어가 그대로다', () => {
		const { play, after, use, film } = open('c', true);
		after(idle, 'c-now', 'c-long');
		after(() => play.flip(1));
		const key = play.wanted?.key;
		expect([play.wanted?.id, play.used]).toEqual(['c-long', 'c-now']);
		use('c', 'c-long');
		expect([play.wanted?.id, play.used, film('c-long').key === key]).toEqual(['c-long', 'c-long', true]);
		after(() => play.flip(1));
		expect(play.wanted?.id).toBe('c-now');
		after(() => play.flip(-1));
		expect(play.wanted?.id).toBe('c-long');
	});
});

describe('화면 가득 보기', () => {
	it('뒤 슬라이드로 나가 다 그려지면 그 슬라이드의 도착이 되고, 플레이어는 끊기지 않는다', () => {
		const { play, after, passed, film } = open('b', true);
		after(play.enter);
		expect([play.full, play.big, play.step]).toEqual([true, true, 4]);
		expect(after(() => play.move(1))).toEqual(['b', 5]);
		const { key } = film('b-now');
		expect(after(idle, 'b-now')).toEqual(['c', 0]);
		expect([passed.mock.calls.length, film('c-now').key]).toEqual([1, key]);
		expect(play.placeOf(film('c-now'))).toBe(5);
	});

	it('다 그려지기 전에 또 넘겨도 한 단계씩 간다. 앞으로 돌아가면 그 슬라이드의 마지막 모습이다', () => {
		const { play, after } = open('b', true);
		after(play.enter);
		after(() => play.move(1));
		expect(after(() => play.move(1))).toEqual(['c', 1]);
		expect(after(() => { play.move(-1); play.move(-1); })).toEqual(['c', -1]);
		expect(after(idle, 'c-now')).toEqual(['b', 2]);
		expect(play.canNext).toBe(true);
	});

	it('다른 버전을 보던 채로 넘어가면 짝인 버전을 이어서 보고, 짝이 없는 슬라이드도 지난다', () => {
		const { play, after, film } = open('b', true);
		after(play.enter, 'b-now', 'b-long');
		after(() => play.look('b-long'), 'b-long');
		after(() => play.move(1));
		const { key } = film('b-long');
		expect(after(idle, 'b-long')).toEqual(['c', 0]);
		expect([play.wanted?.id, play.wanted?.key === key, play.used]).toEqual(['c-long', true, 'c-now']);
		after(() => play.seek(3), 'c-long');
		after(() => play.move(1));
		expect(after(idle, 'c-long')).toEqual(['d', 0]);
		expect(play.films).toHaveLength(1);
	});

	it('덱의 처음과 끝에서 멈춘다', () => {
		const { play, after } = open('c', true);
		after(play.enter);
		after(() => play.move(1), 'c-now');
		after(() => play.move(1), '');
		expect([play.row?.id, play.step, play.canNext]).toEqual(['d', 1, false]);
		expect(after(() => play.move(1))).toEqual(['d', 1]);
	});

	it('끝내면 보던 슬라이드에 머물고, 버전이 없는 슬라이드였으면 가까운 것을 준다', () => {
		const { play, after, address } = open('c', true);
		after(play.enter);
		after(() => play.move(1), 'c-now');
		expect(play.row?.id).toBe('d');
		let stay: string | null = null;
		after(() => { stay = play.leave(); });
		expect([stay, play.full]).toEqual(['c', false]);
		address.at = stay;
		flushSync();
		expect(play.row?.id).toBe('c');
	});
});
