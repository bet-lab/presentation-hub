import { describe, expect, it } from 'vitest';
import {
	DeckMessage,
	DeckRejected,
	DeckReplyTarget,
	FirstStop,
	LastStop,
	NextStop,
	OtherMessage,
	PreviousStop,
	ThemeChange
} from './deck.model.ts';
import { Load, LoadRejected, NoReplyTarget } from './load.model.ts';
import { readHubMessage } from './message.wire.ts';

// 허브 화면이 플레이어에 보내는 deck·key·theme 메시지를 읽는다.

const ORIGIN = 'http://hub.test';
const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
const GEN = '/g/0123456789abcdef';

const deckMessage = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
	type: 'deck',
	seq: 1,
	deck: { v: 1 },
	sceneMetas: { scenes: [] },
	scenes: { a: { js: `${GEN}/scenes/a.js`, css: [`${GEN}/assets/a.css`] } },
	themes: { default: { css: `${GEN}/themes/default/theme-0a1b2c3d.css`, fonts: [`${GEN}/themes/default/fonts/r.woff2`] } },
	at: 0,
	...o
});

const fieldsOf = (read: unknown): string[] => {
	if (!(read instanceof DeckRejected)) throw new Error('거절이 아니다');
	return read.fields.map((f) => f.text).sort();
};

describe('readHubMessage — deck', () => {
	it('맞는 deck 을 읽는다. 덱과 장면 메타 목록은 뜯어보지 않고 그대로 담는다', () => {
		const deck = { v: 1, anything: ['그대로'] };
		const metas = { scenes: '꼴은 덱을 펴는 쪽이 본다' };
		const read = readHubMessage(deckMessage({ seq: 7, deck, sceneMetas: metas, at: 3 }), BASE);
		if (!(read instanceof DeckMessage)) throw new Error('deck 이 아니다');
		expect(read.seq.value).toBe(7);
		expect(read.at.value).toBe(3);
		expect(read.source.deck).toBe(deck);
		expect(read.source.sceneMetas).toBe(metas);
	});

	it('칸마다 틀린 값을 모두 담아 거절하고, seq 를 읽었으면 답할 곳을 함께 담는다', () => {
		const read = readHubMessage(
			deckMessage({
				seq: -1,
				scenes: { 'Bad Id': { js: `${GEN}/a.js`, css: [] }, b: { js: 5, css: 'x.css' }, c: null },
				themes: { 'Bad Theme': { css: `${GEN}/t.css`, fonts: [] }, plain: { css: 1, fonts: 'f.woff2' }, x: [] },
				at: 1.5
			}),
			BASE
		);
		expect(fieldsOf(read)).toEqual(
			[
				'seq',
				'scenes.Bad Id',
				'scenes.b.js',
				'scenes.b.css',
				'scenes.c',
				'themes.Bad Theme',
				'themes.plain.css',
				'themes.plain.fonts',
				'themes.x',
				'at'
			].sort()
		);
		expect(read instanceof DeckRejected && read.replyTo).toBeInstanceOf(NoReplyTarget);

		const noTables = readHubMessage(deckMessage({ seq: 2, scenes: [], themes: 'default', at: -1 }), BASE);
		expect(fieldsOf(noTables)).toEqual(['at', 'scenes', 'themes']);
		const target = noTables instanceof DeckRejected ? noTables.replyTo : null;
		if (!(target instanceof DeckReplyTarget)) throw new Error('답할 곳이 없다');
		expect(target.seq.value).toBe(2);

		// 빠진 칸도 틀린 칸이다
		const bare = readHubMessage({ type: 'deck', seq: 3 }, BASE);
		expect(fieldsOf(bare)).toEqual(['at', 'scenes', 'themes']);
	});

	it('장면·테마·글꼴 주소는 플레이어와 출처가 같고 /g/<세대 id>/ 아래인 것만 받는다', () => {
		const ok = readHubMessage(
			deckMessage({
				scenes: { a: { js: `${ORIGIN}${GEN}/scenes/a.js`, css: [] } },
				themes: { 'brand--dark': { css: '/g/fedcba9876543210/themes/brand--dark/theme-1.css', fonts: [] } }
			}),
			BASE
		);
		expect(ok).toBeInstanceOf(DeckMessage);

		const outside = [
			'https://evil.test/g/0123456789abcdef/x',
			'/themes/default/theme.css',
			'/g/0123/x.css',
			`${GEN}/../../etc/passwd`,
			'//evil.test/g/0123456789abcdef/x',
			`${GEN}/x.css?v=1`
		];
		for (const url of outside) {
			expect(fieldsOf(readHubMessage(deckMessage({ scenes: { a: { js: url, css: [] } } }), BASE)), url).toEqual([
				'scenes.a.js'
			]);
			expect(
				fieldsOf(readHubMessage(deckMessage({ scenes: { a: { js: `${GEN}/a.js`, css: [url] } } }), BASE)),
				url
			).toEqual(['scenes.a.css']);
			expect(fieldsOf(readHubMessage(deckMessage({ themes: { t: { css: url, fonts: [] } } }), BASE)), url).toEqual([
				'themes.t.css'
			]);
			expect(
				fieldsOf(readHubMessage(deckMessage({ themes: { t: { css: `${GEN}/t.css`, fonts: [url] } } }), BASE)),
				url
			).toEqual(['themes.t.fonts']);
		}
	});
});

describe('readHubMessage — key·theme·그 밖', () => {
	it('key 의 code 를 다음·이전·처음·끝으로 읽는다', () => {
		const move = (code: string, shiftKey = false) => readHubMessage({ type: 'key', code, shiftKey }, BASE);
		for (const code of ['ArrowRight', 'ArrowDown', 'Space', 'PageDown']) expect(move(code), code).toBeInstanceOf(NextStop);
		for (const code of ['ArrowLeft', 'ArrowUp', 'PageUp']) expect(move(code), code).toBeInstanceOf(PreviousStop);
		expect(move('Home')).toBeInstanceOf(FirstStop);
		expect(move('End')).toBeInstanceOf(LastStop);
		// shiftKey 는 꼴만 본다. 8a 의 키는 건너뛰기뿐이다
		expect(move('ArrowRight', true)).toBeInstanceOf(NextStop);
	});

	it('모르는 code 와 꼴이 틀린 key·theme 은 버린다', () => {
		const other = [
			{ type: 'key', code: 'KeyA', shiftKey: false },
			{ type: 'key', code: 'Enter', shiftKey: false },
			{ type: 'key', code: 'ArrowRight' },
			{ type: 'key', code: 'ArrowRight', shiftKey: 'no' },
			{ type: 'key', code: 39, shiftKey: false },
			{ type: 'theme', theme: 'Bad Theme' },
			{ type: 'theme' },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'mounted', seq: 1, scene: 'a' },
			null,
			'deck'
		];
		for (const data of other) expect(readHubMessage(data, BASE), JSON.stringify(data)).toBeInstanceOf(OtherMessage);
	});

	it('theme 은 테마 id 를 읽는다', () => {
		const read = readHubMessage({ type: 'theme', theme: 'brand--dark' }, BASE);
		if (!(read instanceof ThemeChange)) throw new Error('theme 이 아니다');
		expect(read.theme.text).toBe('brand--dark');
	});

	it('load 는 1단계 그대로 읽는다', () => {
		const load = {
			type: 'load',
			seq: 1,
			scene: { id: 'a', js: `${GEN}/scenes/a.js`, css: [] },
			input: { progress: 0, time: 0, props: {}, phase: 'active', mode: 'edit', seed: 0, canvas: { width: 1280, height: 720 } }
		};
		expect(readHubMessage(load, BASE)).toBeInstanceOf(Load);
		expect(readHubMessage({ ...load, seq: 'x' }, BASE)).toBeInstanceOf(LoadRejected);
	});
});
