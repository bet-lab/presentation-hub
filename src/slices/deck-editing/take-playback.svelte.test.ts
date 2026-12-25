/** 고르기 화면의 재생. 어느 슬라이드의 어느 단계에서 어느 버전이 보이는지를, 플레이어가 자리를 다 그렸다고 알리는 때에 맞춰 본다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckJson, KeptTakeJson, SegmentJson } from './format.wire.ts';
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

/** 화면이 따라 바뀔 때까지 기다린다 */
const settle = () => vi.advanceTimersByTimeAsync(0);

async function open(at: string | null = null, big = false) {
	let now = $state.raw(deck);
	const address = $state({ at, big });
	const passed = vi.fn();
	const made: ReturnType<typeof createTakePlayback>[] = [];
	end = $effect.root(() => {
		made.push(createTakePlayback({ view: () => ({ deck: now, generation }), at: () => address.at, big: () => address.big, passed }));
	});
	const [play] = made;
	await settle();
	const film = (id: string) => {
		const found = play.films.find((row) => row.id === id);
		if (!found) throw new Error(id + ' 버전이 없다');
		return found;
	};
	return {
		play, address, passed, film,
		/** 화면을 손댄 뒤의 모습. 이름이 있으면 그 버전의 플레이어가 자리를 다 그렸다 */
		async after(act: () => void, ...drawn: string[]) {
			act();
			await settle();
			for (const id of drawn) play.arrive(film(id), play.placeOf(film(id)));
			await settle();
			return [play.row?.id, play.step];
		},
		async edit(change: (segments: SegmentJson[]) => SegmentJson[]) {
			now = { ...now, segments: change(now.segments) };
			await settle();
		},
		async use(segment: string, take: string) {
			const segments = useTakes(now.segments, segment, take, code);
			if ('refused' in segments) throw new Error('바꿀 수 없다');
			now = { ...now, segments };
			await settle();
		},
		shown: () => play.films.find(({ reel }) => reel === play.showing)?.id
	};
}
const idle = () => undefined;

describe('여는 자리', () => {
	it('버전이 없는 구간의 주소면 그 뒤의 버전 있는 슬라이드를, 뒤에도 없으면 마지막 것을 다 펼친 모습으로 연다', async () => {
		const seen: unknown[] = [];
		for (const at of [null, 'a', 'b', 'c', 'd', '없는 구간']) {
			const { play } = await open(at);
			seen.push([play.row?.id, play.step, play.last, play.used]);
			end?.();
		}
		expect(seen).toEqual([['b', 4, 4, 'b-now'], ['b', 4, 4, 'b-now'], ['b', 4, 4, 'b-now'], ['c', 3, 3, 'c-now'], ['c', 3, 3, 'c-now'], ['b', 4, 4, 'b-now']]);
	});

	it('버전이 하나도 없는 덱이면 보일 슬라이드가 없다', async () => {
		const { play, edit } = await open();
		await edit((segments) => segments.filter(({ takes }) => !takes));
		expect([play.row, play.films, play.canNext, play.canBack]).toEqual([null, [], false, false]);
	});
});

describe('단계', () => {
	it('나란히 볼 때는 이 슬라이드 안에서만 넘어간다', async () => {
		const { play, after } = await open('b');
		expect(play.canNext).toBe(false);
		expect(await after(() => play.move(1))).toEqual(['b', 4]);
		expect(await after(() => play.seek(0))).toEqual(['b', 0]);
		expect(play.canBack).toBe(false);
		expect(await after(() => play.move(-1))).toEqual(['b', 0]);
	});

	it('크게 볼 때는 앞 슬라이드에서 들어오고 뒤 슬라이드로 나가는 것까지 넘긴다', async () => {
		const { play, after, film } = await open('b', true);
		expect(await after(() => play.move(1))).toEqual(['b', 5]);
		// b 의 2단계 버전은 자리 2(도착)~4 이고, 그 뒤는 c 의 도착이다.
		expect(play.placeOf(film('b-now'))).toBe(5);
		expect(await after(() => { play.seek(0); play.move(-1); })).toEqual(['b', -1]);
		expect(play.placeOf(film('b-now'))).toBe(1);
	});

	it('단계가 가장 많던 버전이 없어지거나 돌아와도 다 펼친 모습이 그대로 다 펼친 모습이다', async () => {
		const { play, edit } = await open('b');
		const without = (segments: SegmentJson[]) => segments.map((row) => row.id === 'b' ? { ...row, takes: row.takes?.map((take) => take.id === 'b-long' ? kept('b-long', 3, { pair: 'p' }) : take) } : row);
		await edit(without);
		expect([play.step, play.last]).toEqual([3, 3]);
		await edit(() => deck.segments);
		expect([play.step, play.last]).toEqual([4, 4]);
		play.seek(1);
		await edit(without);
		expect([play.step, play.last]).toEqual([1, 3]);
	});

	it('다른 슬라이드로 가면 보던 버전과 단계를 잊고 다 펼친 모습으로 연다', async () => {
		const { play, address, after } = await open('b', true);
		await after(() => { play.look('b-long'); play.seek(1); });
		expect(play.wanted?.id).toBe('b-long');
		expect(await after(() => { address.at = 'c'; })).toEqual(['c', 3]);
		expect(play.wanted?.id).toBe('c-now');
	});
});

describe('이어서 보기', () => {
	it('앞 슬라이드의 마지막 모습에서 시작해, 보이는 버전이 모두 그려진 뒤에 한 단계씩 넘기고 끝에서 멈춘다', async () => {
		const { play, after } = await open('b');
		expect(await after(play.play, 'b-now')).toEqual(['b', -1]);
		await vi.advanceTimersByTimeAsync(5000);
		// 나란히 놓은 다른 버전이 아직이다.
		expect(play.step).toBe(-1);
		for (let step = -1; step < 4; step++) {
			await after(idle, 'b-now', 'b-long');
			await vi.advanceTimersByTimeAsync(899);
			expect(play.step).toBe(step);
			await vi.advanceTimersByTimeAsync(1);
			expect(play.step).toBe(step + 1);
		}
		expect(play.playing).toBe(true);
		await after(idle, 'b-now', 'b-long');
		expect([play.playing, play.step]).toEqual([false, 4]);
	});

	it('그릴 수 없는 버전은 기다리지 않는다', async () => {
		const { play, after } = await open('c');
		await after(play.play, 'c-now', 'c-long');
		await vi.advanceTimersByTimeAsync(900);
		expect(play.step).toBe(0);
	});

	it('멈추거나 손으로 넘기면 저절로 넘어가지 않는다', async () => {
		const { play, after } = await open('b');
		await after(() => play.seek(1));
		await after(play.play, 'b-now', 'b-long');
		await after(play.play);
		await vi.advanceTimersByTimeAsync(5000);
		expect([play.playing, play.step]).toEqual([false, 1]);
		await after(play.play, 'b-now', 'b-long');
		await after(() => play.move(1), 'b-now', 'b-long');
		await vi.advanceTimersByTimeAsync(5000);
		expect([play.playing, play.step]).toEqual([false, 2]);
	});

	it('덱의 첫 슬라이드면 도착부터 본다', async () => {
		const { play, edit, after } = await open('b');
		await edit((segments) => segments.slice(1));
		expect(await after(play.play)).toEqual(['b', 0]);
	});
});

describe('크게 볼 때의 버전', () => {
	it('고른 버전을 다 그릴 때까지 앞에 보이던 버전을 두고, 다 그리면 바꾼다', async () => {
		const { play, after, shown } = await open('b', true);
		await after(idle, 'b-now');
		await after(() => play.flip(1));
		expect([play.wanted?.id, shown()]).toEqual(['b-long', 'b-now']);
		await after(idle, 'b-long');
		expect(shown()).toBe('b-long');
		await after(() => play.flip(1));
		expect(shown()).toBe('b-now');
	});

	it('고른 버전을 다 그리기 전에 다음 슬라이드로 넘겨도 짝인 버전을 이어서 본다', async () => {
		const { play, after } = await open('b', true);
		await after(play.enter, 'b-now');
		await after(() => play.flip(1));
		await after(() => play.move(1));
		await after(() => play.move(1));
		expect([play.row?.id, play.wanted?.id]).toEqual(['c', 'c-long']);
	});

	it('그릴 수 없는 버전은 건너뛰고, 보던 버전을 쓰기 시작해도 플레이어가 그대로다', async () => {
		const { play, after, use, film } = await open('c', true);
		await after(idle, 'c-now', 'c-long');
		await after(() => play.flip(1));
		const key = play.wanted?.key;
		expect([play.wanted?.id, play.used]).toEqual(['c-long', 'c-now']);
		await use('c', 'c-long');
		expect([play.wanted?.id, play.used, film('c-long').key === key]).toEqual(['c-long', 'c-long', true]);
		await after(() => play.flip(1));
		expect(play.wanted?.id).toBe('c-now');
		await after(() => play.flip(-1));
		expect(play.wanted?.id).toBe('c-long');
	});
});

describe('화면 가득 보기', () => {
	it('뒤 슬라이드로 나가 다 그려지면 그 슬라이드의 도착이 되고, 플레이어는 끊기지 않는다', async () => {
		const { play, after, passed, film } = await open('b', true);
		await after(play.enter);
		expect([play.full, play.big, play.step]).toEqual([true, true, 4]);
		expect(await after(() => play.move(1))).toEqual(['b', 5]);
		const { key } = film('b-now');
		expect(await after(idle, 'b-now')).toEqual(['c', 0]);
		expect([passed.mock.calls.length, film('c-now').key]).toEqual([1, key]);
		expect(play.placeOf(film('c-now'))).toBe(5);
	});

	it('다 그려지기 전에 또 넘겨도 한 단계씩 간다. 앞으로 돌아가면 그 슬라이드의 마지막 모습이다', async () => {
		const { play, after } = await open('b', true);
		await after(play.enter);
		await after(() => play.move(1));
		expect(await after(() => play.move(1))).toEqual(['c', 1]);
		expect(await after(() => { play.move(-1); play.move(-1); })).toEqual(['c', -1]);
		expect(await after(idle, 'c-now')).toEqual(['b', 2]);
		expect(play.canNext).toBe(true);
	});

	it.each<[string, (play: ReturnType<typeof createTakePlayback>) => void, string]>([
		['버전을 바꾸면 그 슬라이드의 버전이 바뀐다', (play) => play.flip(1), 'c-long'],
		['보는 버전을 쓰면 그 슬라이드의 것을 쓴다', (play) => play.land(), 'c-now'],
		['보기를 끝내면 그 슬라이드에 머문다', (play) => { play.leave(); }, 'c-now']
	])('넘어가는 움직임이 끝나기 전에도 이미 보이는 슬라이드의 것으로 듣는다: %s', async (_, press, seen) => {
		const { play, after } = await open('b', true);
		await after(play.enter);
		expect(await after(() => play.move(1))).toEqual(['b', 5]);
		expect(await after(() => press(play))).toEqual(['c', 0]);
		expect(play.wanted?.id).toBe(seen);
	});

	it('다른 버전을 보던 채로 넘어가면 짝인 버전을 이어서 보고, 짝이 없는 슬라이드도 지난다', async () => {
		const { play, after, film } = await open('b', true);
		await after(play.enter, 'b-now', 'b-long');
		await after(() => play.look('b-long'), 'b-long');
		await after(() => play.move(1));
		const { key } = film('b-long');
		expect(await after(idle, 'b-long')).toEqual(['c', 0]);
		expect([play.wanted?.id, play.wanted?.key === key, play.used]).toEqual(['c-long', true, 'c-now']);
		await after(() => play.seek(3), 'c-long');
		await after(() => play.move(1));
		expect(await after(idle, 'c-long')).toEqual(['d', 0]);
		expect(play.films).toHaveLength(1);
	});

	it('덱의 처음과 끝에서 멈춘다', async () => {
		const { play, after } = await open('c', true);
		await after(play.enter);
		await after(() => play.move(1), 'c-now');
		await after(() => play.move(1), '');
		expect([play.row?.id, play.step, play.canNext]).toEqual(['d', 1, false]);
		expect(await after(() => play.move(1))).toEqual(['d', 1]);
	});

	it('끝내면 보던 슬라이드와 단계에 머문다. 주소가 늦게 따라와도 앞 슬라이드로 튀지 않고, 그 뒤에는 주소를 따른다', async () => {
		const { play, after, address } = await open('b', true);
		await after(play.enter);
		await after(() => play.move(1), 'b-now');
		expect(await after(() => { play.leave(); })).toEqual(['c', 0]);
		expect(await after(() => { address.at = 'c'; })).toEqual(['c', 0]);
		expect(await after(() => { address.at = 'b'; })).toEqual(['b', 4]);
	});

	it('끝내면 보던 슬라이드에 머물고, 버전이 없는 슬라이드였으면 가까운 것을 준다', async () => {
		const { play, after, address } = await open('c', true);
		await after(play.enter);
		await after(() => play.move(1), 'c-now');
		expect(play.row?.id).toBe('d');
		let stay: string | null = null;
		await after(() => { stay = play.leave(); });
		expect([stay, play.full]).toEqual(['c', false]);
		address.at = stay;
		await settle();
		expect(play.row?.id).toBe('c');
	});
});
