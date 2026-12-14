import { describe, expect, it } from 'vitest';
import { createEmbedPlayer } from './embed-player.svelte.ts';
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
		expect(player.view).toEqual({ at: null, notices: [], failure: null });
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

		player.receive({ type: 'stop-failed', seq: 1, at: 1, message: '장면이 없다' });
		expect(player.view.failure).toContain('장면이 없다');
		player.receive({ type: 'deck-rejected', seq: 1, message: 'at 3 은 밖이다' });
		expect(player.view.failure).toContain('at 3 은 밖이다');
		expect(player.view.at).toBeNull();
	});

	it('새로 보내는 메시지는 앞 동작의 알림과 실패를 지운다. 지금 자리는 다음 stop 까지 둔다', () => {
		const { player, posted } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'theme-unavailable', seq: 1, theme: 'brand' });
		player.receive({ type: 'stop', seq: 1, at: 0 });
		player.theme('default');
		expect(posted.at(-1)).toEqual({ type: 'theme', theme: 'default' });
		expect(player.view).toEqual({ at: 0, notices: [], failure: null });
		player.receive({ type: 'stop-failed', seq: 1, at: 0, message: 'x' });
		player.key({ type: 'key', code: 'End', shiftKey: false });
		expect(player.view.failure).toBeNull();
	});

	it('deck 을 다시 보내면 지금 자리를 비운다(새 덱의 stop 을 기다린다)', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'stop', seq: 1, at: 0 });
		player.deck(generation, deck, 0);
		expect(player.view.at).toBeNull();
	});

	it('load 의 답과 꼴이 틀린 답은 읽지 않는다', () => {
		const { player } = harness();
		player.deck(generation, deck, 0);
		player.receive({ type: 'mounted', seq: 1, scene: 'a' });
		player.receive({ type: 'stop', seq: 1 });
		expect(player.view).toEqual({ at: null, notices: [], failure: null });
	});
});
