// timeline 이 편 덧씌운 값을 stage-build 의 작은 그림 서명과 테마 비교가 읽는다. 세대의 해시를 고정해
// 값이 없는 덱의 서명이 형식을 더하기 전과 같은지도 본다.
import { expect, it } from 'vitest';
import { comparisonResponse, sceneMetasOf, thumbnailSource, type GenerationsJson } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck, type JsonValue } from '../../src/slices/timeline/index.ts';

type JsonObject = { [key: string]: JsonValue };

const digest = (letter: string) => letter.repeat(64);
const current: GenerationsJson = {
	generation: {
		dir: '/generation', themeErrors: [],
		manifest: {
			id: 'g', player: { html: 'player.html', js: 'player.js', css: [] },
			scenes: {
				note: {
					js: 'note.js', css: [], preview: {},
					meta: {
						id: 'note', version: 1, name: '메모', kind: 'slide', fields: {}, anchors: [], beats: null, beatDur: 700,
						continuable: false, variantOf: null
					}
				}
			},
			themes: { default: { css: 'default.css', fonts: [] }, paper: { css: 'paper.css', fonts: [] } },
			signatures: {
				player: digest('a'), bake: digest('b'), scenes: [['note', digest('c')]],
				themes: [['default', digest('d')], ['paper', digest('e')]]
			}
		}
	},
	lastBuild: null
};
const scenes = sceneMetasOf(current);
const segment = (over: JsonObject = {}): JsonObject => ({ id: 'one', scene: 'note', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [], ...over });
const deckOf = (over: JsonObject = {}, ...segments: JsonObject[]) => ({
	v: 1, id: 'sample', title: '덱', theme: 'default', canvas: { w: 1280, h: 720 }, ...over,
	segments: segments.length ? segments : [segment()]
});
const ports = (deck: ReturnType<typeof deckOf>) => ({
	open: async () => ({ opened: { ok: true as const, deck, warnings: [] }, derived: [] }),
	expand: (input: Parameters<typeof expandDeck>[0]) => expandDeck(input, scenes),
	preview: () => { throw new Error('장면 미리보기를 열었다'); },
	hashes: () => [],
	hasMedia: async () => true
});
async function signature(deck: ReturnType<typeof deckOf>, query = '') {
	const source = await thumbnailSource(current, { deck: 'sample', stop: '0' }, new URLSearchParams(query), false, ports(deck));
	if ('status' in source) throw new Error(source.message);
	return source.signature;
}

const type = { title: { weight: 700 }, scale: 1.2 };
const adjust = [{ at: '/title', text: '제목', size: 80 }];

it('덧씌운 값이 없는 덱의 서명은 그대로이고 값마다 달라진다', async () => {
	const plain = await signature(deckOf());
	expect(plain).toBe('7ae2a8207a6d05159c03a99499aa058225782450bd2a31429f78a6158564f56e');
	const changes = await Promise.all([
		signature(deckOf({ type })), signature(deckOf({ type: { ...type, scale: 1.3 } })),
		signature(deckOf({}, segment({ canvas: { w: 1280, h: 800 } }))),
		signature(deckOf({}, segment({ adjust }))), signature(deckOf({}, segment({ adjust: [{ ...adjust[0], size: 81 }] })))
	]);
	expect(new Set([plain, ...changes]).size).toBe(changes.length + 1);
});

it('테마를 견줄 때는 덱의 글자 설정을 빼고 그렸다고 알린다', async () => {
	const typed = deckOf({ type }, segment({ adjust }));
	const bare = deckOf({}, segment({ adjust }));
	for (const theme of ['theme=default', 'theme=paper']) expect(await signature(typed, theme)).toBe(await signature(bare, theme));
	expect(await signature(typed)).not.toBe(await signature(bare));
	const stops = async (deck: ReturnType<typeof deckOf>) =>
		(await comparisonResponse(current, 'sample', new URLSearchParams(), 'stops', ports(deck))).json();
	expect(await stops(typed)).toMatchObject({ stops: 1, withoutType: true });
	expect(await stops(bare)).not.toHaveProperty('withoutType');
});
