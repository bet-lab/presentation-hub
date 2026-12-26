import { describe, expect, it } from 'vitest';
import { createEmbedPlayer, drawing } from './embed-player.svelte.ts';
import type { EmbedGenerationJson } from './embed.wire.ts';

const generation: EmbedGenerationJson = {
	id: '0123456789abcdef',
	player: '/g/0123456789abcdef/player.html',
	playerFiles: ['assets/_player-a.js'],
	scenes: {},
	themes: {},
	sceneMetas: { scenes: [] }
};
const deck = { v: 1, id: 'demo', title: '덱', theme: 'default' };

const harness = () => {
	const posted: unknown[] = [];
	const player = createEmbedPlayer({ post: (message) => posted.push(message) });
	return { player, posted };
};

describe('createEmbedPlayer', () => {
	it('전환 진단은 현 덱의 가장 새 이동만 기억하고 자리와 끝 답 알림을 건드리지 않는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'stop', seq: 1, at: 0 });
		const report = { type: 'transition', seq: 1, move: 4, segment: 's2', requested: 'morph', actual: 'crossfade',
			matched: [], excluded: [{ name: 'heading', reason: '없음' }], reason: '짝 없음' };
		player.receive(report);
		player.receive({ ...report, move: 3 });
		expect(player.transition).toEqual(report);
		expect(player.view).toEqual({ at: 0, rejected: false, notices: [], failure: null });
		player.deck(generation, deck, 1);
		player.receive(report);
		expect(player.transition).toBeNull();
	});

	it('deck 마다 새 seq 를 달아 보내고, 그 seq 의 stop 으로 지금 자리를 적는다. 같은 seq 의 stop 이 여럿 오면 마지막 것이 지금 자리다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		expect(posted).toMatchObject([{ type: 'deck', seq: 1, at: 0 }]);
		expect(player.view.at).toBeNull();
		player.receive({ type: 'stop', seq: 1, at: 0 });
		expect(player.view.at).toBe(0);
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		player.receive({ type: 'stop', seq: 1, at: 1 });
		player.receive({ type: 'stop', seq: 1, at: 2 });
		expect(player.view.at).toBe(2);
		expect(posted).toEqual([expect.objectContaining({ type: 'deck', seq: 1 }), { type: 'key', code: 'ArrowRight', shiftKey: false }]);
	});

	it('더 새 deck 을 보낸 뒤 늦게 온 앞 seq 의 답은 버린다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.deck(generation, deck, 0);
		player.receive({ type: 'stop', seq: 1, at: 0 });
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'brand' });
		player.receive({ type: 'deck-rejected', seq: 1, message: 'x' });
		expect(player.view).toEqual({ at: null, rejected: false, notices: [], failure: null });
		player.receive({ type: 'stop', seq: 2, at: 0 });
		expect(player.view.at).toBe(0);
	});

	it('theme-unavailable·font-unavailable 은 알림으로, deck-rejected·stop-failed 는 실패로 적는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'brand' });
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'default', fonts: ['a', 'b'] });
		player.receive({ type: 'stop', seq: 1, at: 0 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['theme-unavailable', 'font-unavailable']);
		expect(player.view.notices[0]?.text).toContain('brand');
		expect(player.view.notices[1]?.text).toContain('2');
		expect(player.view.failure).toBeNull();

		// stop-failed 는 그 자리의 준비됨이 실패했다는 답이다(화면은 그려져 있을 수 있다). 글이 그렸는지를 단정하지 않는다
		player.receive({ type: 'stop-failed', seq: 1, at: 1, message: '장면이 없다' });
		expect(player.view.failure).toBe('2번째 화면을 준비하지 못했습니다. 장면이 없다');
		// 지금 자리는 stop 에서만 옮긴다(마지막으로 준비된 자리)
		expect(player.view.at).toBe(0);
		player.receive({ type: 'deck-rejected', seq: 1, message: 'at 3 은 밖이다' });
		expect(player.view.failure).toBe('덱을 그리지 못했습니다. at 3 은 밖이다');
		expect(player.view.at).toBeNull();
	});

	it('key·theme 을 보내도 알림과 실패는 남는다. 실패는 새 stop 이 지운다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'brand' });
		player.receive({ type: 'stop', seq: 1, at: 0 });
		player.theme('default');
		expect(posted.at(-1)).toEqual({ type: 'theme', theme: 'default' });
		expect(player.view).toEqual({ at: 0, rejected: false, notices: [expect.objectContaining({ kind: 'theme-unavailable' })], failure: null });
		player.receive({ type: 'stop-failed', seq: 1, at: 0, message: 'x' });
		player.key({ type: 'key', code: 'End', shiftKey: false });
		expect(posted.at(-1)).toEqual({ type: 'key', code: 'End', shiftKey: false });
		expect(player.view.failure).toContain('x');
		player.receive({ type: 'stop', seq: 1, at: 2 });
		expect(player.view.failure).toBeNull();
		expect(player.view.at).toBe(2);
	});

	it('알림은 끝 답이 올 때 그 앞에 온 알림들로 바뀐다. 같은 알림이 쌓이지 않고, 알림 없이 온 끝 답은 앞 알림을 걷는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		// 끝 답이 오기 전에는 화면의 알림을 바꾸지 않는다
		expect(player.view.notices).toEqual([]);
		player.receive({ type: 'stop', seq: 1, at: 0 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		// 다음 자리도 같은 글꼴을 받지 못했다: 알림이 남고, 두 번 쌓이지 않는다
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		player.receive({ type: 'stop', seq: 1, at: 1 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		// 다른 테마를 걸었다: 그 끝 답이 올 때 그 앞에 온 알림으로 바뀐다
		player.theme('missing');
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'missing' });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		player.receive({ type: 'stop', seq: 1, at: 1 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['theme-unavailable']);
		// 알림 없이 온 끝 답은 앞 알림을 걷는다
		player.theme('default');
		player.receive({ type: 'stop', seq: 1, at: 1 });
		expect(player.view.notices).toEqual([]);
		// stop-failed 도 끝 답이다
		player.theme('missing');
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'missing' });
		player.receive({ type: 'stop-failed', seq: 1, at: 1, message: 'x' });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['theme-unavailable']);
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		player.receive({ type: 'stop-failed', seq: 1, at: 2, message: 'y' });
		expect(player.view.notices).toEqual([]);
		// deck-rejected 도 끝 답이다
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'missing' });
		player.receive({ type: 'stop', seq: 1, at: 2 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['theme-unavailable']);
		player.receive({ type: 'deck-rejected', seq: 1, message: 'z' });
		expect(player.view.notices).toEqual([]);
	});

	it('끝 답 하나 앞에 같은 알림이 거듭 와도 한 번만 적는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'missing' });
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		player.receive({ type: 'stop', seq: 1, at: 0 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable', 'theme-unavailable']);
	});

	it('앞 동작의 답을 받기 전에 다음 동작을 보내도, 뒤 동작의 알림 없는 끝 답이 앞 동작의 알림을 걷는다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'stop', seq: 1, at: 0 });
		// 없는 테마를 건다. 플레이어는 그 알림과 stop 을 보냈지만 아직 닿지 않았다
		expect(player.theme('missing')).toBe(true);
		// 그 답을 받기 전에 정상 테마를 건다
		expect(player.theme('default')).toBe(true);
		expect(posted.slice(1)).toEqual([
			{ type: 'theme', theme: 'missing' },
			{ type: 'theme', theme: 'default' }
		]);
		// 앞 동작의 알림과 stop 이 닿는다
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'missing' });
		player.receive({ type: 'stop', seq: 1, at: 0 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['theme-unavailable']);
		// 뒤 동작의 stop 은 알림 없이 온다. 화면에 앞 테마의 알림이 남지 않는다
		player.receive({ type: 'stop', seq: 1, at: 0 });
		expect(player.view.notices).toEqual([]);
	});

	it('효과 없는 키(답이 없다) 뒤에 자동 진행의 stop 이 알림과 함께 오면 알림이 남는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		player.receive({ type: 'stop', seq: 1, at: 0 });
		// 처음 자리에서 이전 키: 플레이어는 답하지 않는다
		player.key({ type: 'key', code: 'ArrowLeft', shiftKey: false });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		// 자동 진행으로 다음 자리에 닿았다. 그 stop 앞에 그때 유효한 알림이 다시 온다
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		player.receive({ type: 'stop', seq: 1, at: 1 });
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		expect(player.view.at).toBe(1);
	});

	it('끝 답 없이 모으던 알림은 새 deck 을 보낼 때와 clear 에서 버린다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'missing' });
		// 끝 답이 오기 전에 새 deck 을 보낸다. 새 덱의 stop 에 앞 덱의 알림이 실리지 않는다
		player.deck(generation, deck, 0);
		player.receive({ type: 'stop', seq: 2, at: 0 });
		expect(player.view.at).toBe(0);
		expect(player.view.notices).toEqual([]);
		player.receive({ type: 'font-unavailable', seq: 2, theme: 'brand', fonts: ['a'] });
		player.clear();
		// clear 도 seq 를 올린다. 그 뒤의 deck 이 보낸 seq 로 답한다
		player.deck(generation, deck, 1);
		expect(posted.at(-1)).toMatchObject({ type: 'deck', seq: 4, at: 1 });
		player.receive({ type: 'stop', seq: 4, at: 1 });
		expect(player.view.at).toBe(1);
		expect(player.view.notices).toEqual([]);
	});

	it('deck-rejected 뒤에는 key·theme 을 보내지 않고 까닭이 남는다. 다음 deck 이 풀어 준다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'deck-rejected', seq: 1, message: '정지 자리가 없다' });
		expect(player.view).toEqual({ at: null, rejected: true, notices: [], failure: expect.stringContaining('정지 자리가 없다') });
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		player.theme('default');
		expect(posted).toEqual([expect.objectContaining({ type: 'deck', seq: 1 })]);
		expect(player.view.rejected).toBe(true);
		expect(player.view.failure).toContain('정지 자리가 없다');

		player.deck(generation, deck, 0);
		expect(player.view).toEqual({ at: null, rejected: false, notices: [], failure: null });
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		expect(posted.at(-1)).toEqual({ type: 'key', code: 'ArrowRight', shiftKey: false });
	});

	it('deck 을 보내기 전에는 key·theme 을 보내지 않는다', () => {
		const { player, posted } = harness();
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		player.theme('default');
		expect(posted).toEqual([]);
	});

	it('deck 을 다시 보내면 지금 자리와 실패를 비운다(새 덱의 stop 을 기다린다). 알림은 새 덱의 답이 바꾼다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		player.receive({ type: 'stop-failed', seq: 1, at: 0, message: 'x' });
		player.deck(generation, deck, 0);
		expect(player.view.at).toBeNull();
		expect(player.view.failure).toBeNull();
		expect(player.view.notices.map((n) => n.kind)).toEqual(['font-unavailable']);
		player.receive({ type: 'stop', seq: 2, at: 0 });
		expect(player.view.notices).toEqual([]);
	});

	it('clear 는 덱이 없는 상태로 돌린다. 앞 덱의 늦은 답을 읽지 않고 key·theme 을 보내지 않는다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'brand' });
		player.receive({ type: 'stop-failed', seq: 1, at: 0, message: 'x' });
		player.clear();
		expect(player.view).toEqual({ at: null, rejected: false, notices: [], failure: null });
		player.receive({ type: 'stop', seq: 1, at: 1 });
		player.receive({ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: ['a'] });
		expect(player.view).toEqual({ at: null, rejected: false, notices: [], failure: null });
		player.key({ type: 'key', code: 'ArrowRight', shiftKey: false });
		player.theme('default');
		expect(posted).toEqual([expect.objectContaining({ type: 'deck', seq: 1 })]);
	});

	it('theme 은 보냈는지를 돌려준다. 덱이 없거나 거절됐거나 clear 뒤에는 보내지 않고 거짓이다', () => {
		const { player, posted } = harness();
		expect(player.theme('brand')).toBe(false);
		player.deck(generation, deck, 0);
		expect(player.theme('brand')).toBe(true);
		player.receive({ type: 'deck-rejected', seq: 1, message: 'x' });
		expect(player.theme('brand')).toBe(false);
		player.deck(generation, deck, 0);
		player.clear();
		expect(player.theme('brand')).toBe(false);
		expect(posted.filter((message) => typeof message === 'object' && message !== null && Reflect.get(message, 'type') === 'theme')).toHaveLength(1);
	});

	it('그리는 중은 자리도 거절도 실패도 없는 때뿐이다. 첫 deck 의 stop-failed 는 그리는 중이 아니다', () => {
		const { player } = harness();
		// 대기: deck 을 보내고 stop 을 기다린다
		player.deck(generation, deck, 0);
		expect(drawing(player.view)).toBe(true);
		// 준비 실패: 첫 deck 의 첫 자리의 준비됨이 실패했다(자리 없음, 실패 글 있음)
		player.receive({ type: 'stop-failed', seq: 1, at: 0, message: '장면이 없다' });
		expect(player.view.at).toBeNull();
		expect(drawing(player.view)).toBe(false);
		// 그린 자리
		player.deck(generation, deck, 0);
		player.receive({ type: 'stop', seq: 2, at: 0 });
		expect(drawing(player.view)).toBe(false);
		// 거절
		player.deck(generation, deck, 0);
		player.receive({ type: 'deck-rejected', seq: 3, message: 'x' });
		expect(drawing(player.view)).toBe(false);
		// clear 뒤(새 문서를 기다리는 동안 등)는 다시 대기다
		player.clear();
		expect(drawing(player.view)).toBe(true);
	});

	it('load 의 답과 꼴이 틀린 답은 읽지 않는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'mounted', seq: 1, scene: 'a' });
		player.receive({ type: 'stop', seq: 1 });
		expect(player.view).toEqual({ at: null, rejected: false, notices: [], failure: null });
	});
});
