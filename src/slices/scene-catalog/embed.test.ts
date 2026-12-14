import { describe, expect, it } from 'vitest';
import { deckMessage, readEmbedReply, themeMessage, type EmbedGenerationJson } from './embed.wire.ts';

const generation: EmbedGenerationJson = {
	id: '0123456789abcdef',
	player: '/g/0123456789abcdef/player.html',
	playerFiles: ['assets/_player-a.js', 'assets/_player-a.css'],
	scenes: { 'sample-card': { js: '/g/0123456789abcdef/scenes/sample-card-x.js', css: ['/g/0123456789abcdef/assets/s.css'] } },
	themes: { default: { css: '/g/0123456789abcdef/themes/default/theme-1.css', fonts: ['/g/0123456789abcdef/themes/default/fonts/a.woff2'] } },
	sceneMetas: { scenes: [{ id: 'sample-card', version: 1 }] }
};
const deck = { v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] };

describe('deckMessage', () => {
	it('세대의 장면·테마 주소와 장면 메타, 덱 파일을 그대로 싣고 at 과 seq 를 단다', () => {
		expect(deckMessage(7, generation, deck, 0)).toEqual({
			type: 'deck',
			seq: 7,
			deck,
			sceneMetas: generation.sceneMetas,
			scenes: generation.scenes,
			themes: generation.themes,
			at: 0
		});
	});
});

describe('themeMessage', () => {
	it('고른 테마 id 를 싣는다', () => {
		expect(themeMessage('with-font')).toEqual({ type: 'theme', theme: 'with-font' });
	});
});

describe('readEmbedReply', () => {
	it('deck·key·theme 의 답 다섯 가지를 읽는다', () => {
		const replies = [
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'font-unavailable', seq: 1, theme: 'default', fonts: ['http://h/g/x/themes/default/fonts/a.woff2'] },
			{ type: 'deck-rejected', seq: 1, message: 'deck 메시지의 칸이 맞지 않다: at' },
			{ type: 'stop-failed', seq: 1, at: 2, message: '장면이 없다' }
		];
		for (const reply of replies) expect(readEmbedReply(reply), reply.type).toEqual(reply);
	});

	it('load 의 답(mounted·failed), 모르는 type, 틀린 꼴은 null 이다', () => {
		for (const data of [
			{ type: 'mounted', seq: 1, scene: 'a' },
			{ type: 'failed', seq: 1, scene: 'a', message: 'x' },
			{ type: 'key', code: 'ArrowRight', shiftKey: false },
			{ type: 'stop', seq: '1', at: 0 },
			{ type: 'font-unavailable', seq: 1, theme: 'default' },
			null,
			'stop'
		]) {
			expect(readEmbedReply(data), JSON.stringify(data)).toBeNull();
		}
	});
});
