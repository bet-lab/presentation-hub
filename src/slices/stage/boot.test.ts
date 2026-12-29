import { afterEach, describe, expect, it } from 'vitest';
import { Boot, BootDeck, BootRejected, CaptureMode, DeckUnopened, EmbedMode, PresentMode } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import { MediaHash } from './canvas.values.ts';
import { documentBoot } from './player.client.ts';

// 플레이어 문서의 부트 값(<script type="application/json" id="ph-boot">). 발표 주소의 문서는 허브 서버가, embed 문서는 넣지 않고,
// 여기서는 시험이 넣는다. 모드와 덱(또는 덱을 열지 못한 까닭)을 읽는 법과, 문서에서 찾아 읽는 법을 본다.

const bootOf = (read: Boot | BootRejected): Boot => {
	if (!(read instanceof Boot)) throw new Error(`부트 값을 읽지 못했다: ${read.fields.map((f) => f.text).join(', ')}`);
	return read;
};

const fieldsOf = (read: Boot | BootRejected): string[] => {
	if (!(read instanceof BootRejected)) throw new Error('거절이 아니다');
	return read.fields.map((f) => f.text).sort();
};

const GEN = '0123456789abcdef';
/** 플레이어 문서의 주소. 발표 주소의 문서는 /decks/<id>/present 에 있고 세대 파일은 같은 출처의 /g/<세대>/ 아래다 */
const BASE = 'https://hub.test/decks/demo/present';
const DECK = { v: 1, id: 'demo', title: '덱', theme: 'default', segments: [] };
const META_LIST = { scenes: [{ id: 'title' }] };

/** 서버가 발표·캡처 문서에 넣는 덱 꼴의 부트 값 */
const deckBoot = (mode: 'present' | 'capture'): Record<string, unknown> => ({
	mode,
	deck: DECK,
	sceneMetas: META_LIST,
	generation: GEN,
	scenes: { title: { js: `/g/${GEN}/scenes/title.js`, css: [`/g/${GEN}/scenes/title.css`] } },
	themes: { default: { css: `/g/${GEN}/themes/default/theme.css`, fonts: [`/g/${GEN}/themes/default/a.woff2`] } },
	derived: []
});

const hexOf = (letter: string): string => letter.repeat(64);

const hashOf = (hex: string): MediaHash => {
	const hash = MediaHash.parse(hex);
	if (!(hash instanceof MediaHash)) throw new Error(`해시가 아니다: ${hex}`);
	return hash;
};

/** 덱을 열지 못한 문서의 부트 값 */
const errorBoot = (mode: 'present' | 'capture'): Record<string, unknown> => ({
	mode,
	errors: [{ rule: 'deck-json', path: '/segments', message: '덱 파일을 JSON 으로 읽지 못했다' }]
});

const deckOf = (boot: Boot): BootDeck => {
	const mode = boot.mode;
	if (!(mode instanceof PresentMode || mode instanceof CaptureMode)) throw new Error('덱을 싣는 모드가 아니다');
	if (!(mode.deck instanceof BootDeck)) throw new Error('덱이 아니다');
	return mode.deck;
};

describe('readBoot 의 present·capture', () => {
	it('덱 꼴은 덱과 장면 메타를 뜯지 않고 싣고, 세대와 장면·테마 주소를 문서 주소 기준 절대 주소로 읽는다', () => {
		for (const mode of ['present', 'capture'] as const) {
			const deck = deckOf(bootOf(readBoot(JSON.stringify(deckBoot(mode)), BASE)));
			expect(deck.source.deck).toEqual(DECK);
			expect(deck.source.sceneMetas).toEqual(META_LIST);
			expect(deck.generation.text).toBe(GEN);
			expect(deck.scenes.scenes.map((s) => [s.name.text, s.js.href, s.css.map((c) => c.href)])).toEqual([
				['title', `https://hub.test/g/${GEN}/scenes/title.js`, [`https://hub.test/g/${GEN}/scenes/title.css`]]
			]);
			expect(deck.themes.themes.map((t) => [t.name.text, t.css.href, t.fonts.map((f) => f.href)])).toEqual([
				['default', `https://hub.test/g/${GEN}/themes/default/theme.css`, [`https://hub.test/g/${GEN}/themes/default/a.woff2`]]
			]);
		}
	});

	it.each(['input', 'screen'] as const)('%s 판은 발표 덱에만 허용하고 잘못된 판은 부트 오류로 보고한다', (key) => {
		for (const value of [null, '', 'a'.repeat(63), 'g'.repeat(64), 2]) {
			expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('present'), [key]: value }), BASE))).toEqual([key]);
		}
		const value = hexOf('a');
		expect(deckOf(bootOf(readBoot(JSON.stringify({ ...deckBoot('present'), [key]: value }), BASE)))[key]?.text).toBe(value);
		expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('capture'), [key]: value }), BASE))).toEqual([key]);
	});

	it('에이전트용 주소는 발표 덱에만 허용하고, 한 줄이라도 틀리면 거절한다', () => {
		const good = { deck: '덱 「덱」 (decks/demo/deck.json)', slides: [{ line: '- 1번 「하나」', edit: '/decks/demo/edit?segment=a' }] };
		const read = deckOf(bootOf(readBoot(JSON.stringify({ ...deckBoot('present'), references: good }), BASE))).references;
		expect(read?.deck.text).toBe(good.deck);
		expect(read?.slides.map((slide) => ({ line: slide.line.text, edit: slide.edit.path }))).toEqual(good.slides);
		expect(deckOf(bootOf(readBoot(JSON.stringify(deckBoot('present')), BASE))).references).toBeNull();
		expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('capture'), references: good }), BASE))).toEqual(['references']);
		const [slide] = good.slides;
		for (const references of [
			null, [], { ...good, deck: '' }, { ...good, deck: '두\n줄' }, { ...good, slides: {} }, { ...good, more: 1 },
			{ ...good, slides: [slide, { line: '- 2번' }] }, { ...good, slides: [{ ...slide, edit: 'https://other.test/' }] }, { ...good, slides: [{ ...slide, at: 0 }] }
		]) {
			expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('present'), references }), BASE))).toEqual(['references']);
		}
	});

	it('요청을 남기는 곳은 발표 덱에만 허용하고, 주소나 덱 id 가 틀리면 거절한다', () => {
		const good = { url: '/api/w/draft/requests', deck: 'my-talk-2', events: '/w/draft/events', ask: '요청을 기다려 줘\n둘째 줄' };
		const read = deckOf(bootOf(readBoot(JSON.stringify({ ...deckBoot('present'), requests: good }), BASE))).requests;
		expect([read?.url.path, read?.deck.text, read?.events.path, read?.ask.text]).toEqual([good.url, good.deck, good.events, good.ask]);
		expect(deckOf(bootOf(readBoot(JSON.stringify(deckBoot('present')), BASE))).requests).toBeNull();
		expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('capture'), requests: good }), BASE))).toEqual(['requests']);
		for (const requests of [
			null, [], { url: good.url, deck: good.deck }, { ...good, more: 1 }, { ...good, events: 'https://other.test/events' }, { ...good, ask: '' }, { ...good, ask: 1 },
			{ ...good, url: 'https://other.test/api/requests' }, { ...good, url: '//other.test/' }, { ...good, deck: '../demo' }, { ...good, deck: '' }
		]) {
			expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('present'), requests }), BASE))).toEqual(['requests']);
		}
	});

	it('오류 꼴은 덱을 열지 못한 까닭을 싣는다. 문서 주소 없이도 읽는다', () => {
		for (const mode of ['present', 'capture'] as const) {
			const boot = bootOf(readBoot(JSON.stringify({ ...errorBoot(mode), fontTimeoutMs: 100 })));
			const read = boot.mode;
			if (!(read instanceof PresentMode || read instanceof CaptureMode)) throw new Error('덱을 싣는 모드가 아니다');
			expect(read).toBeInstanceOf(mode === 'present' ? PresentMode : CaptureMode);
			expect(read.deck).toBeInstanceOf(DeckUnopened);
			if (!(read.deck instanceof DeckUnopened)) return;
			expect(read.deck.issues.map((i) => [i.rule.text, i.path.text, i.message.text])).toEqual([
				['deck-json', '/segments', '덱 파일을 JSON 으로 읽지 못했다']
			]);
			expect(boot.fontTimeout.ms).toBe(100);
		}
	});

	it('덱 꼴의 칸이 빠지거나 틀리면 그 칸을 모두 담아 거절한다', () => {
		expect(fieldsOf(readBoot('{"mode":"present"}', BASE))).toEqual(['deck', 'derived', 'generation', 'sceneMetas', 'scenes', 'themes']);
		const boot = deckBoot('present');
		expect(fieldsOf(readBoot(JSON.stringify({ ...boot, deck: [], sceneMetas: 'x', generation: 'G' }), BASE))).toEqual([
			'deck',
			'generation',
			'sceneMetas'
		]);
		// 세대 파일은 같은 출처의 그 세대 폴더 아래에 있다
		const elsewhere = {
			...boot,
			scenes: {
				title: { js: 'https://other.test/g/0123456789abcdef/a.js', css: [] },
				card: { js: '/g/fedcba9876543210/card.js', css: [] },
				'bad id': { js: `/g/${GEN}/x.js`, css: [] }
			},
			themes: { default: { css: `/g/${GEN}/t.css`, fonts: ['/elsewhere.woff2'] } }
		};
		expect(fieldsOf(readBoot(JSON.stringify(elsewhere), BASE))).toEqual([
			'scenes.bad id',
			'scenes.card.js',
			'scenes.title.js',
			'themes.default.fonts'
		]);
		// 문서 주소가 없으면 장면·테마 주소를 읽을 수 없다
		expect(fieldsOf(readBoot(JSON.stringify(boot)))).toEqual(['base']);
	});

	it('파생본 표는 원본마다 서버가 고른 재생용과 포스터를 싣고, 원본의 주소 자리에 줄 매체를 답한다', () => {
		const [video, play, poster, still, image] = [hexOf('a'), hexOf('b'), hexOf('c'), hexOf('d'), hexOf('e')];
		const derived = [
			{ original: video, play, poster },
			{ original: still, play: null, poster }
		];
		const boot = bootOf(readBoot(JSON.stringify({ ...deckBoot('present'), derived }), BASE));
		expect(deckOf(boot).derived).toBe(boot.derived);
		// 재생용이 있는 원본은 그 파생본을, 재생용이 없거나 표에 없는 원본은 원본을 쓴다
		expect(boot.derived.playable(hashOf(video)).hex).toBe(play);
		expect(boot.derived.playable(hashOf(still)).hex).toBe(still);
		expect(boot.derived.playable(hashOf(image)).hex).toBe(image);
	});

	it('부트 값으로 덱을 받지 않은 문서의 파생본 표는 비어 있다', () => {
		for (const text of [null, '{"mode":"embed"}', JSON.stringify(errorBoot('capture'))]) {
			expect(bootOf(readBoot(text, BASE)).derived.playable(hashOf(hexOf('a'))).hex, String(text)).toBe(hexOf('a'));
		}
	});

	it('파생본 표가 목록이 아니거나 줄의 꼴이 틀리면 그 칸을 담아 거절한다', () => {
		const row = { original: hexOf('a'), play: hexOf('b'), poster: null };
		const wrong = (derived: unknown): string[] => fieldsOf(readBoot(JSON.stringify({ ...deckBoot('capture'), derived }), BASE));
		expect(wrong({})).toEqual(['derived']);
		expect(wrong(null)).toEqual(['derived']);
		expect(
			wrong([
				row,
				{ ...row, play: `media:${hexOf('b')}` },
				{ ...row, original: hexOf('A') },
				{ original: hexOf('a'), play: null },
				{ ...row, extra: 1 },
				'x'
			])
		).toEqual(['derived.1', 'derived.2', 'derived.3', 'derived.4', 'derived.5']);
	});

	it('모드와 꼴에 없는 열쇠는 거절한다', () => {
		expect(fieldsOf(readBoot(JSON.stringify({ mode: 'embed', deck: DECK }), BASE))).toEqual(['deck']);
		expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('present'), errors: [] }), BASE))).toEqual([
			'deck',
			'derived',
			'errors',
			'generation',
			'sceneMetas',
			'scenes',
			'themes'
		]);
		expect(fieldsOf(readBoot(JSON.stringify({ ...deckBoot('capture'), at: 2 }), BASE))).toEqual(['at']);
	});

	it('오류 꼴의 항목은 rule·path·message 글 셋이고 하나 이상이다', () => {
		const issue = { rule: 'r', path: '', message: 'm' };
		expect(readBoot(JSON.stringify({ mode: 'present', errors: [issue, issue] }))).toBeInstanceOf(Boot);
		for (const errors of [[], [{ ...issue, extra: 1 }], [{ rule: 'r', message: 'm' }], [{ ...issue, rule: 3 }], 'x']) {
			expect(fieldsOf(readBoot(JSON.stringify({ mode: 'present', errors }))), JSON.stringify(errors)).toEqual(['errors']);
		}
	});
});

describe('readBoot', () => {
	it('부트 값이 없으면 embed 와 글꼴 한도 15초다', () => {
		const boot = bootOf(readBoot(null));
		expect(boot.mode).toBeInstanceOf(EmbedMode);
		expect(boot.fontTimeout.ms).toBe(15_000);
	});

	it('맞는 값은 모드를 경우별로 읽고, 글꼴 한도는 적힌 값이거나 15초다', () => {
		const embed = bootOf(readBoot('{"mode":"embed","fontTimeoutMs":250}'));
		expect(embed.mode).toBeInstanceOf(EmbedMode);
		expect(embed.fontTimeout.ms).toBe(250);
		const present = bootOf(readBoot(JSON.stringify(deckBoot('present')), BASE));
		expect(present.mode).toBeInstanceOf(PresentMode);
		expect(present.fontTimeout.ms).toBe(15_000);
		const capture = bootOf(readBoot(` ${JSON.stringify({ ...deckBoot('capture'), fontTimeoutMs: 0 })} `, BASE));
		expect(capture.mode).toBeInstanceOf(CaptureMode);
		expect(capture.fontTimeout.ms).toBe(0);
	});

	it('틀린 값은 틀린 칸을 모두 담아 거절한다', () => {
		expect(fieldsOf(readBoot('{"mode":"embed"'))).toEqual(['json']);
		expect(fieldsOf(readBoot(''))).toEqual(['json']);
		expect(fieldsOf(readBoot('"embed"'))).toEqual(['boot']);
		expect(fieldsOf(readBoot('[]'))).toEqual(['boot']);
		expect(fieldsOf(readBoot('{}'))).toEqual(['mode']);
		expect(fieldsOf(readBoot('{"mode":"edit","fontTimeoutMs":-1}'))).toEqual(['fontTimeoutMs', 'mode']);
		for (const ms of ['"15000"', '1.5', 'null', '1e400']) {
			expect(fieldsOf(readBoot(`{"mode":"embed","fontTimeoutMs":${ms}}`)), ms).toEqual(['fontTimeoutMs']);
		}
		// 모르는 열쇠는 만든 쪽(허브 서버)과 판이 어긋난 것이다. 잘못 적은 이름이 기본값으로 숨지 않게 거절한다
		expect(fieldsOf(readBoot('{"mode":"embed","fontTimeout":250}'))).toEqual(['fontTimeout']);
	});
});

describe('documentBoot', () => {
	afterEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	const putBoot = (text: string, type = 'application/json'): void => {
		const script = document.createElement('script');
		script.type = type;
		script.id = 'ph-boot';
		script.textContent = text;
		document.head.append(script);
	};

	it('문서에 부트 값이 없으면 기본값이다', () => {
		const boot = documentBoot(document);
		expect(boot.mode).toBeInstanceOf(EmbedMode);
		expect(boot.fontTimeout.ms).toBe(15_000);
	});

	it('문서의 #ph-boot 를 읽는다', () => {
		putBoot('{"mode":"embed","fontTimeoutMs":40}');
		const boot = documentBoot(document);
		expect(boot.mode).toBeInstanceOf(EmbedMode);
		expect(boot.fontTimeout.ms).toBe(40);
	});

	it('발표 문서의 덱 꼴 부트 값을 문서 주소로 읽는다(장면·테마 주소는 문서와 출처가 같다)', () => {
		const origin = new URL(document.URL).origin;
		putBoot(JSON.stringify(deckBoot('present')));
		const boot = documentBoot(document);
		const deck = deckOf(boot);
		expect(boot.mode).toBeInstanceOf(PresentMode);
		expect(deck.scenes.scenes.map((s) => s.js.href)).toEqual([`${origin}/g/${GEN}/scenes/title.js`]);
	});

	it('틀린 부트 값이면 틀린 칸을 적어 던진다. 플레이어는 시작하지 않는다', () => {
		putBoot('{"mode":"embed","fontTimeoutMs":"soon"}');
		expect(() => documentBoot(document)).toThrow('부트 값(#ph-boot)의 칸이 맞지 않다: fontTimeoutMs');
	});
});
