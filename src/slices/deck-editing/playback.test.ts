// 재생 단추를 눌렀을 때 시작할 자리와 멈춘 뒤에 설 자리를 본다.
import { expect, it } from 'vitest';
import type { DeckJson } from './format.wire.ts';
import { playRequest, restPlace } from './playback.client.ts';

const row = (id: string, beats: number[], range?: [number, number]) =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: {}, beats: beats.map((at) => ({ at })), ...(range && { range }) });
const deck: DeckJson = {
	v: 1, id: 'demo', title: '도시', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [row('bare', []), row('one', [0.4, 1]), row('part', [0.6], [0.2, 0.6]), row('still', [])]
};
const whole = (segment: string) => ({ segment, from: null, until: 'end' });

it.each([
	['도착', { segment: 'one', beat: 0 }],
	['0%', { segment: 'one', progress: 0 }],
	['마지막 멈춤 지점', { segment: 'one', beat: 2 }],
	['100%', { segment: 'one', progress: 1 }]
])('%s에서는 앞 슬라이드에서 넘어오는 것부터 보인다', (_, target) => {
	expect(playRequest(deck, target)).toEqual(whole('one'));
});

it('가운데서는 그 자리부터 이어 가고, 도착이나 끝도 쓰는 구간을 기준으로 가린다', () => {
	expect(playRequest(deck, { segment: 'one', progress: 0.7 })).toEqual({ segment: 'one', from: 0.7, until: 'end' });
	expect(playRequest(deck, { segment: 'one', beat: 1 })).toEqual({ segment: 'one', from: 0.4, until: 'end' });
	expect(playRequest(deck, { segment: 'part', progress: 0.2 })).toEqual(whole('part'));
	expect(playRequest(deck, { segment: 'part', progress: 0.3 })).toEqual({ segment: 'part', from: 0.3, until: 'end' });
	expect(playRequest(deck, { segment: 'part', progress: 0.6 })).toEqual(whole('part'));
});

it('도착에 멈춰 선 재생은 처음으로 돌아가지 않고 이어 간다. 이어 갈 곳이 없으면 처음부터다', () => {
	expect(playRequest(deck, { segment: 'one', beat: 0 }, true)).toEqual({ segment: 'one', from: 0, until: 'end' });
	expect(playRequest(deck, { segment: 'one', beat: 2 }, true)).toEqual(whole('one'));
	expect(playRequest(deck, { segment: 'still', beat: 0 }, true)).toEqual(whole('still'));
});

it('전환을 보고 있으면 전환만 보이고, 움직임이 없는 첫 슬라이드와 없는 슬라이드는 재생하지 않는다', () => {
	expect(playRequest(deck, { segment: 'one', t: 0.5 })).toEqual({ segment: 'one', from: null, until: 'arrival' });
	expect(playRequest(deck, { segment: 'still', beat: 0 })).toEqual(whole('still'));
	expect(playRequest(deck, { segment: 'bare', beat: 0 })).toBeNull();
	expect(playRequest(deck, { segment: 'gone', beat: 0 })).toBeNull();
});

it('멈춘 자리는 막대의 눈금에 맞추고, 들어오는 중이었으면 도착에 선다', () => {
	const from = { segment: 'one', beat: 0 };
	expect(restPlace(from, { segment: 'one', progress: 0.33349 })).toEqual({ segment: 'one', progress: 0.333 });
	expect(restPlace(from, { segment: 'one', beat: 1 })).toEqual({ segment: 'one', beat: 1 });
	expect(restPlace(from, { segment: 'one', t: 0.4 })).toEqual({ segment: 'one', beat: 0 });
	expect(restPlace({ segment: 'one', t: 1 }, { segment: 'one', t: 0.4 })).toEqual({ segment: 'one', t: 0.4 });
	expect(restPlace({ segment: 'one', t: 0.2 }, { segment: 'one', beat: 0 })).toEqual({ segment: 'one', t: 1 });
});

it('마지막 지점의 즉시 넘김은 다음 장이 있을 때만 현재 위치에서 재생한다', () => {
	const timed = structuredClone(deck);
	timed.segments[1].beats[1].auto = 0;
	const target = { segment: 'one', beat: 2 };
	expect(playRequest(timed, target)).toEqual({ segment: 'one', from: 1, until: 'end' });
	timed.segments.splice(2);
	expect(playRequest(timed, target)).toEqual(whole('one'));
});
