// 허브 화면과 플레이어가 주고받는 메시지의 계약. 받는 쪽 stage(message.wire.ts)가 꼴의 정본이고, 보내는 쪽 scene-catalog 는
// stage 를 import하지 않으므로 꼴을 따로 적는다(catalog.wire.ts 의 load, embed.wire.ts 의 deck·key·theme 과 답).
// 여기서 둘이 맞는지 본다. 한쪽만 고치면 svelte-check 가 이 파일에서 실패한다. 값으로는 scene-catalog 가 지은 메시지를 stage 가
// 읽는지, 덮개가 넘기는 키와 플레이어가 받는 키가 같은지, 답을 읽는 함수가 stage 의 답을 모두 읽는지 본다.
// 시험용 페이지의 데이터(stage-build 의 EmbedPageJson)와 장면 화면의 데이터(StageScreenJson)가 scene-catalog 가 받는 꼴에 대입되는지,
// 장면 화면이 load 에 싣는 기본 테마를 stage 가 deck 의 테마와 같은 꼴로 읽는지도 본다.
import { describe, expect, it } from 'vitest';
import {
	readPreviewReply, type PreviewGenerationJson, type PreviewMessageJson as SentPreview, type PreviewReplyJson as ReceivedPreview
} from '../../src/slices/deck-editing/index.ts';
import {
	COVER_KEYS,
	createCoverKeys,
	deckMessage,
	loadMessage,
	progressMessage,
	readPlayerReply,
	readEmbedReply,
	themeMessage,
	type DeckMessageJson as SentDeck,
	type EmbedGenerationJson,
	type EmbedPageJson as ShownPage,
	type EmbedReplyJson,
	type KeyMessageJson as SentKey,
	type LoadMessageJson as SentLoad,
	type LoadReplyJson,
	type ProgressMessageJson as SentProgress,
	type SceneScreenJson as ShownScreen,
	type ThemeMessageJson as SentTheme
} from '../../src/slices/scene-catalog/index.ts';
import type { EmbedPageJson as ServedPage, StageScreenJson as ServedScreen } from '../../src/slices/stage-build/index.server.ts';
import {
	PLAYER_KEYS,
	readHubMessage,
	type DeckMessageJson,
	type KeyMessageJson,
	type LoadMessageJson,
	type PlayerReplyJson,
	type PreviewMessageJson,
	type PreviewReplyJson,
	type ProgressMessageJson,
	type ThemeMessageJson
} from '../../src/slices/stage/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assignable<A, B> = [A] extends [B] ? true : false;

// 보내는 메시지는 받는 쪽의 꼴에 대입된다. stage 는 deck 의 덱과 장면 메타를 뜯어보지 않으므로(unknown) deck 은 한쪽으로만 본다
const deck: Assignable<SentDeck, DeckMessageJson> = true;
const load: Assignable<SentLoad, LoadMessageJson> = true;
const progress: Same<SentProgress, ProgressMessageJson> = true;
const key: Same<SentKey, KeyMessageJson> = true;
const theme: Same<SentTheme, ThemeMessageJson> = true;
const preview: Same<SentPreview, PreviewMessageJson> = true;
const received: Same<ReceivedPreview, PreviewReplyJson> = true;
const generationShape: Assignable<NonNullable<ServedPage['generation']>, PreviewGenerationJson> = true;
// 장면 화면과 덱, 편집기 답을 모두 합친 것이 플레이어의 답이다.
const replies: Same<PlayerReplyJson, LoadReplyJson | EmbedReplyJson | ReceivedPreview> = true;
// 서버가 내는 시험용 페이지의 데이터는 화면이 받는 꼴에 대입된다
const page: Assignable<ServedPage, ShownPage> = true;
// 서버가 내는 장면 화면의 데이터(load 에 실을 테마 포함)는 장면 화면이 받는 꼴과 같다
const screen: Assignable<ServedScreen, ShownScreen> = true;
// 장면 화면이 load 에 싣는 테마는 stage 가 읽는 theme 칸과 같은 꼴이다
const loadTheme: Same<NonNullable<Extract<SentLoad, { theme: unknown }>['theme']>, NonNullable<LoadMessageJson['theme']>> = true;

/** 메시지가 싣는 장면·테마 파일의 세대 */
const GEN = '/g/0123456789abcdef';
/**
 * 플레이어 문서의 주소. stage 는 장면·테마 주소를 이 문서와 같은 출처이고 경로가 /g/<세대 id>/ 꼴인 것만 받는다. 세대 id 는 문서의
 * 것과 달라도 된다(플레이어 파일이 같은 새 세대는 문서를 그대로 두고 덱만 보낸다). 그래서 문서의 세대를 파일의 세대와 다르게 둔다
 */
const BASE = 'http://hub.test/g/fedcba9876543210/player.html';
const generation: EmbedGenerationJson = {
	id: '0123456789abcdef',
	player: `${GEN}/player.html`,
	playerFiles: ['assets/_player-a.js'],
	scenes: { card: { js: `${GEN}/scenes/card-a.js`, css: [`${GEN}/assets/card-b.css`] } },
	themes: { brand: { css: `${GEN}/themes/brand/theme-0a1b2c3d.css`, fonts: [`${GEN}/themes/brand/fonts/r.woff2`] } },
	sceneMetas: { scenes: [] }
};

/** stage 가 읽은 결과의 종류(클래스 이름). 계약 시험은 stage 의 안쪽 모델을 import하지 않는다 */
const kindOf = (read: object): string => read.constructor.name;

describe('허브 화면과 플레이어의 메시지', () => {
	it('타입이 맞는다(svelte-check 가 본다)', () => {
		expect([deck, load, key, theme, replies, page, screen, loadTheme]).toEqual([true, true, true, true, true, true, true, true]);
	});

	it('공통 미리보기의 눈금을 올릴 때 전달하고 눈금이 없는 경우와 요청에 없는 경우를 구분한다', () => {
		const card = { id: 'card--long', js: GEN + '/scenes/card.js', css: [], preview: { title: '공통' } };
		const sent = loadMessage(4, { ...card, beats: [0.2, 0.8, 1] }, {}, 0.85);
		expect(readHubMessage(sent, BASE)).toMatchObject({
			beats: [{ value: 0.2 }, { value: 0.8 }, { value: 1 }],
			input: { progress: { value: 0.85 }, time: { seconds: 0 }, seed: { value: 0 } }
		});
		expect(readHubMessage(loadMessage(5, { ...card, beats: null }, {}), BASE)).toMatchObject({ beats: [] });
		expect(readHubMessage(loadMessage(6, card, {}), BASE)).toMatchObject({ beats: null });
		for (const beats of [null, '1', [0, 1], [0.2], [NaN, 1], [0.7, 0.2, 1], [1, 1]]) {
			expect(kindOf(readHubMessage({ ...sent, beats }, BASE))).toBe('LoadRejected');
		}
	});

	it('진행도와 올림 번호·갱신 순번을 주고받으며 범위 밖 값과 잘못된 순번은 거른다', () => {
		expect(progress).toBe(true);
		for (let revision = 1; revision <= 101; revision++) {
			const value = (revision - 1) / 100;
			const message = progressMessage(7, 'card', revision, value);
			expect(readHubMessage(message, BASE)).toMatchObject({
				target: { seq: { value: 7 }, scene: { text: 'card' } },
				revision: { value: revision }, progress: { value }
			});
			const done = { type: 'updated', seq: 7, scene: 'card', revision };
			const failed = { ...done, type: 'update-failed', message: '그릴 수 없음' };
			for (const reply of [done, failed]) expect(readPlayerReply(reply)).toEqual(reply);
		}
		for (const revision of [-1, 0, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
			expect(kindOf(readHubMessage(progressMessage(7, 'card', revision, 1), BASE))).toBe('OtherMessage');
			expect(readPlayerReply({ type: 'updated', seq: 7, scene: 'card', revision })).toBeNull();
		}
		for (const value of [-0.1, 1.1, NaN, Infinity]) {
			expect(kindOf(readHubMessage(progressMessage(7, 'card', 1, value), BASE))).toBe('OtherMessage');
		}
	});

	it('덮개가 넘기는 키와 플레이어가 받는 키가 같다', () => {
		expect([...COVER_KEYS].toSorted()).toEqual([...PLAYER_KEYS].toSorted());
	});

	it('scene-catalog 가 지은 deck·key·theme·load 를 stage 가 읽는다', () => {
		const sentDeck = deckMessage(3, generation, { v: 1, id: 'demo', title: '덱', theme: 'brand', segments: [] }, 2);
		const readDeck = readHubMessage(sentDeck, BASE);
		expect(kindOf(readDeck)).toBe('DeckMessage');
		expect(readDeck).toMatchObject({ seq: { value: 3 }, at: { value: 2 } });

		const keys = createCoverKeys();
		for (const code of COVER_KEYS) {
			const sent = keys.down({ code, key: code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false, isComposing: false }).send;
			if (sent === null) throw new Error(`덮개가 ${code} 를 넘기지 않았다`);
			keys.up({ code, key: code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false, isComposing: false });
			const read = readHubMessage(sent, BASE);
			expect(kindOf(read), code).toBe('KeyPress');
			expect(read, code).toMatchObject({ key: { text: code } });
		}

		const readTheme = readHubMessage(themeMessage('brand'), BASE);
		expect(kindOf(readTheme)).toBe('ThemeChange');
		expect(readTheme).toMatchObject({ theme: { text: 'brand' } });

		const card = { id: 'card', js: `${GEN}/scenes/card-a.js`, css: [`${GEN}/assets/card-b.css`], preview: { title: '카드' } };
		const sentLoad = loadMessage(4, card, generation.themes);
		const readLoad = readHubMessage(sentLoad, BASE);
		expect(kindOf(readLoad)).toBe('Load');
		expect(readLoad).toMatchObject({ seq: { value: 4 } });
	});

	it('장면 화면이 load 에 실은 기본 테마를 stage 가 deck 의 테마와 같은 꼴로 읽고, 없으면 테마 없이 읽는다', () => {
		const card = { id: 'card', js: `${GEN}/scenes/card-a.js`, css: [], preview: null };
		const themes = {
			...generation.themes,
			default: { css: `${GEN}/themes/default/theme-4e5f6a7b.css`, fonts: [`${GEN}/themes/default/fonts/d.woff2`] }
		};
		const withTheme = readHubMessage(loadMessage(5, card, themes), BASE);
		expect(kindOf(withTheme)).toBe('Load');
		const theme: unknown = Reflect.get(withTheme, 'theme');
		if (typeof theme !== 'object' || theme === null) throw new Error('load 의 테마를 읽지 못했다');
		expect(kindOf(theme)).toBe('ThemeFiles');
		expect(theme).toMatchObject({
			name: { text: 'default' },
			css: { href: `http://hub.test${themes.default.css}` },
			fonts: [{ href: `http://hub.test${themes.default.fonts[0] ?? ''}` }]
		});

		// 세대에 기본 테마가 없으면 theme 칸 없이 보내고, stage 는 테마 없이 올린다
		const without = readHubMessage(loadMessage(6, card, generation.themes), BASE);
		expect(kindOf(without)).toBe('Load');
		const none: unknown = Reflect.get(without, 'theme');
		if (typeof none !== 'object' || none === null) throw new Error('load 의 테마 자리를 읽지 못했다');
		expect(kindOf(none)).toBe('NoTheme');
	});

	it('장면 화면은 load의 번호를 담은 테마·글꼴 알림도 읽는다', () => {
		const notices: PlayerReplyJson[] = [
			{ type: 'theme-unavailable', seq: 2, theme: 'default' },
			{ type: 'font-unavailable', seq: 2, theme: 'default', fonts: ['https://hub.test/type.woff2'] }
		];
		expect(notices.map(readPlayerReply)).toEqual(notices);
		for (const notice of notices) {
			expect(readPlayerReply({ ...notice, seq: -1 })).toBeNull();
			expect(readPlayerReply({ ...notice, theme: null })).toBeNull();
		}
		expect(readPlayerReply({ ...notices[1], fonts: [123] })).toBeNull();
	});

	it('플레이어를 넣은 화면은 deck·key·theme 의 답 여섯 가지를 모두 읽고, load 의 답은 읽지 않는다', () => {
		const embed: EmbedReplyJson[] = [
			{ type: 'transition', seq: 1, move: 2, segment: 'title', requested: 'morph', actual: 'morph', matched: ['heading'],
				excluded: [{ name: 'caption', reason: '사각형이 비었다' }], reason: null },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'theme-unavailable', seq: 1, theme: 'x' },
			{ type: 'font-unavailable', seq: 1, theme: 'x', fonts: ['/g/0123456789abcdef/themes/x/a.woff2'] },
			{ type: 'deck-rejected', seq: 1, message: 'm' },
			{ type: 'stop-failed', seq: 1, at: 0, message: 'm' }
		];
		const loadReplies: PlayerReplyJson[] = [
			{ type: 'mounted', seq: 1, scene: 's' },
			{ type: 'failed', seq: 1, scene: 's', message: 'm' }
		];
		const report = embed[0];
		for (const bad of [{ move: -1 }, { move: 1.5 }, { seq: -1 }, { segment: '' }, { actual: 'push' },
			{ excluded: [{ name: 'x' }] }, { matched: [] }, { actual: 'crossfade' }, { requested: 'continue' }]) {
			expect(readEmbedReply({ ...report, ...bad })).toBeNull();
		}
		expect(embed.map((reply) => readEmbedReply(reply))).toEqual(embed);
		expect(loadReplies.map((reply) => readEmbedReply(reply))).toEqual([null, null]);
	});
});

describe('편집기의 덱 미리보기', () => {
	it('새 답의 선언과 실제 짝·그림 번호가 일치하고 유한한 배율만 받는다', () => {
		expect([preview, received, generationShape]).toEqual([true, true, true]);
		const stamp = { generation: generation.id, document: 'a'.repeat(32), seq: 3, load: 2 };
		const layout = { batch: 1, s: 0.6, ox: -0.5, oy: 0, width: 769, height: 480, dpr: 2 };
		const transition = { type: 'transition', seq: 3, move: 2, segment: 'a', requested: 'morph', actual: 'morph',
			matched: ['title'], excluded: [{ name: 'photo', reason: '그림 없음' }], reason: null };
		const drawn = { type: 'preview-drawn', ...stamp, layout, at: 2, segment: 'a', time: 2.25, progress: 0.6, warnings: [], transition };
		for (const reply of [drawn, { type: 'preview-layout', ...stamp, layout }, { type: 'preview-failed', ...stamp, message: '오류' },
			{ type: 'values-missing', ...stamp, missing: [{ segment: 'a', item: 2, font: null }, { segment: 'a', item: null, link: 1, font: null }, { segment: null, item: null, font: 'none' }] },
			...[{ beat: 1 }, { progress: 0.3 }, { t: 0.5 }].flatMap((at) => [
				{ type: 'preview-playing', ...stamp, place: { segment: 'a', ...at } }, { type: 'preview-played', ...stamp, place: { segment: 'a', ...at } }
			])]) {
			expect(readPreviewReply(reply)).toEqual(reply);
		}
		for (const patch of [{ seq: 4 }, { segment: 'b' }, { actual: 'continue' }, { matched: ['photo'] }, { reason: '오류' }]) {
			expect(readPreviewReply({ ...drawn, transition: { ...transition, ...patch } })).toBeNull();
		}
		for (const s of [0, -1, Infinity, NaN]) expect(readPreviewReply({ ...drawn, layout: { ...layout, s } })).toBeNull();
		for (const place of [{ segment: 'a' }, { segment: 'a', beat: -1 }, { segment: 'a', progress: 1.2 }, { segment: 'a', beat: 0, t: 0 }, null]) {
			expect(readPreviewReply({ type: 'preview-playing', ...stamp, place })).toBeNull();
		}
	});

	it('재생은 올린 덱에서 시작할 진행도와 끝을 아는 요청만 받는다', () => {
		const base = 'http://hub.test' + generation.player;
		const play = { type: 'preview-play', generation: generation.id, document: '1'.repeat(32), seq: 5, load: 4, segment: 'a', from: 0.3, until: 'end' };
		for (const patch of [{}, { from: null }, { from: null, until: 'arrival' }]) expect(kindOf(readHubMessage({ ...play, ...patch }, base))).toBe('PreviewPlay');
		for (const patch of [
			{ from: 1.5 }, { from: undefined }, { until: 'next' }, { until: 'arrival' }, { segment: '' }, { seq: 4 }, { load: 0 }, { document: '' }, { generation: '0'.repeat(16) }
		]) expect(kindOf(readHubMessage({ ...play, ...patch }, base)), JSON.stringify(patch)).toBe('OtherMessage');
	});

	it('세대와 문서, 올린 덱 번호와 그릴 순번이 맞는 선택만 받는다', () => {
		const base = 'http://hub.test' + generation.player;
		const message = {
			type: 'preview', generation: generation.id, document: '1'.repeat(32), seq: 4, load: 4,
			input: { scenes: generation.scenes, themes: generation.themes, sceneMetas: generation.sceneMetas, deck: {} },
			target: { segment: 'a', progress: 0.6 }
		};
		expect(kindOf(readHubMessage({ type: 'preview-connect', generation: generation.id, seq: 1 }, base))).toBe('PreviewConnect');
		expect(kindOf(readHubMessage({ type: 'preview-close', generation: generation.id, seq: 8, document: message.document }, base))).toBe('PreviewClose');
		expect(kindOf(readHubMessage(message, base))).toBe('PreviewRequest');
		expect(kindOf(readHubMessage(message, ''))).toBe('OtherMessage');
		expect(kindOf(readHubMessage(message, BASE))).toBe('OtherMessage');
		const ref = 'media:' + 'a'.repeat(64);
		const file = new Blob(['그림'], { type: 'image/png' });
		const read = readHubMessage({ ...message, input: { ...message.input, files: { [ref]: file } } }, base);
		expect('files' in read ? read.files.map((one) => [one.media.ref, one.file]) : null).toEqual([[ref, file]]);
		for (const files of [{ [ref]: 'blob:1' }, { ['/media/' + 'a'.repeat(64)]: file }, [file], null]) {
			expect(kindOf(readHubMessage({ ...message, input: { ...message.input, files } }, base))).toBe('OtherMessage');
		}
		for (const target of [{ segment: 'a', t: 1 }, { segment: 'a', beat: 0 }, { segment: 'a', progress: 0 }]) {
			expect(kindOf(readHubMessage({ ...message, input: undefined, seq: 5, target }, base))).toBe('PreviewRequest');
		}
		for (const patch of [
			{ seq: -1 }, { seq: NaN }, { load: 2 }, { load: 5 }, { document: '' }, { generation: '0'.repeat(16) },
			{ target: { segment: 'a', t: NaN } }, { target: { segment: 'a', beat: 1.5 } },
			{ target: { segment: 'a', progress: -0.1 } }, { target: { segment: 'a', progress: 1.1 } },
			{ target: { segment: 'a', progress: 0.5, t: 0 } }, { target: { segment: '', t: 0 } },
			{ input: { ...message.input, scenes: { card: { js: '/g/fedcba9876543210/card.js', css: [] } } } },
			{ input: { ...message.input, themes: { brand: { css: 'https://outside.test' + GEN + '/a.css', fonts: [] } } } }
		]) expect(kindOf(readHubMessage({ ...message, ...patch }, base))).toBe('OtherMessage');
	});
});
