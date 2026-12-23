/** 파일로 연 덱과 장면의 썸네일은 같은 칸 선언, 등장 번호, 매체를 쓴다. */
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { beat, defineScene, list, media, sceneMeta, text, variant } from '@presentation-hub/scene-kit/core';
import { formatDeck } from '../../src/slices/deck-editing/index.server.ts';
import { openDeck } from '../../src/apps/decks.server.ts';
import { openedDeckMediaUses, segmentMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { previewDeck } from '../../src/slices/scene-catalog/index.server.ts';
import { thumbnailSource, type GenerationsJson } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { putDeck } from '../helpers/decks.ts';
import { PROBE_IMAGE, PROBE_VIDEO, readFixtureMedia } from '../helpers/media.ts';

const show = beat({ label: '등장' });
const meta = sceneMeta(defineScene({
	id: 'cards', name: '카드', version: 2, kind: 'slide', migrate: (props) => props, beats: [0.17, 0.83, 1],
	props: { cards: list(variant({ tag: 'role', label: '종류', cases: {
		title: { src: text({ label: '글' }), show },
		photo: { src: media({ label: '그림' }), show },
		video: { src: media({ label: '영상' }), show },
		texture: { src: media({ label: '무늬', pixels: true }), show }
	} })) }
}));
const scenes = { scenes: [meta] };
const props = { cards: [
	{ role: 'title', src: `media:${'0'.repeat(64)}`, show: 0 },
	{ role: 'photo', src: PROBE_IMAGE, show: 1 },
	{ role: 'video', src: PROBE_VIDEO, show: 2 },
	{ role: 'texture', src: PROBE_IMAGE, show: 1 }
] };
const current: GenerationsJson = {
	lastBuild: null, generation: { dir: '', themeErrors: [], manifest: {
		id: 'a', player: { html: '', js: '', css: [] }, themes: { default: { css: '', fonts: [] } },
		scenes: { cards: { js: '', css: [], meta, preview: props } },
		signatures: {
			player: 'a'.repeat(64), bake: 'b'.repeat(64),
			scenes: [['cards', 'c'.repeat(64)]], themes: [['default', 'd'.repeat(64)]]
		}
	} }
};

it('같은 part 의 구간별 번호와 혼합 매체를 보존하고 과거 판은 모든 참조를 남긴다', async () => {
	const content = await copyFixtureContent();
	try {
		const segment = { scene: meta.id, sceneVersion: 2, props, seed: 3, part: 'same' };
		const segments = [
			{ ...segment, id: 'left', range: [0, 0.4], beats: [{ at: 0.17 }, { at: 0.4 }] },
			{ ...segment, id: 'right', range: [0.4, 1], beats: [{ at: 0.83 }, { at: 1 }] }
		];
		const deck = { v: 1, id: 'cards', title: '카드', canvas: { w: 1280, h: 720 }, theme: 'default', segments };
		await putDeck(content.root, 'cards', JSON.stringify(deck));
		const file = join(content.root, 'decks/cards/deck.json');
		const original = await readFile(file, 'utf8');
		const opened = await openDeck({ contentRoot: content.root, id: 'cards', scenes });
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		expect(openedDeckMediaUses(opened, scenes)).toEqual([{ ref: PROBE_IMAGE, pixels: true }, { ref: PROBE_VIDEO, pixels: false }]);
		expect(segmentMediaUses([{ ...segment, sceneVersion: 1 }], scenes)).toEqual([
			{ ref: props.cards[0]?.src, pixels: true }, { ref: PROBE_IMAGE, pixels: true }, { ref: PROBE_VIDEO, pixels: true }
		]);
		const timeline = expandDeck(JSON.parse(formatDeck(opened.deck)), scenes);
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.stops.map(({ progress }) => progress)).toEqual([0, 0.17, 0.4, 0.4, 0.83, 1]);
		expect(timeline.segments.map((item) => item.props)).toEqual([props, props]);
		expect(await readFile(file, 'utf8')).toBe(original);
	} finally {
		await content.cleanup();
	}
});

it('지금 자리의 진행도와 시각이 같아도 같은 구간의 다른 멈춤점이 바뀌면 썸네일 서명이 바뀐다', async () => {
	const content = await copyFixtureContent();
	try {
		const read = readFixtureMedia(content.root);
		/** 구간 도착은 늘 0이고 둘째 멈춤점만 바꾼다. */
		const signature = async (at: number) => {
			const deck = previewDeck('cards', 2, props, [0.17, at, 1]);
			await putDeck(content.root, 'cards', JSON.stringify({ ...deck, id: 'cards' }));
			const source = await thumbnailSource(current, { deck: 'cards', stop: '0' }, new URLSearchParams(), false, {
				open: async (id) => ({ opened: await openDeck({ contentRoot: content.root, id, scenes }), derived: [] }),
				preview: previewDeck, expand: (data) => expandDeck(data, scenes),
				hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice(6)),
				hasMedia: async (hash) => (await read(hash)) !== null
			});
			if ('status' in source) throw new Error(source.message);
			return source.signature;
		};
		expect(await signature(0.83)).not.toBe(await signature(0.76));
	} finally {
		await content.cleanup();
	}
});

it('장면 썸네일은 실제 기본 멈춤점과 선택한 갈래의 매체를 사용해 도착 자리에서 찍는다', async () => {
	const seen: string[] = [];
	const result = await thumbnailSource(current, { scene: 'cards' }, new URLSearchParams(), false, {
		open: async () => { throw new Error('장면 미리보기에 덱을 열었다'); },
		preview: previewDeck,
		expand: (data) => expandDeck(data, scenes),
		hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice(6)),
		hasMedia: async (hash) => { seen.push(hash); return true; }
	});
	expect(result).toMatchObject({ index: 0, stops: 4 });
	expect(seen).toEqual([PROBE_IMAGE.slice(6), PROBE_VIDEO.slice(6)]);
});

it('첫 화면과 목표 화면이 준비하는 각 구간의 등장 진행도와 선택한 매체만 서명하고 판이 다르면 재사용을 막는다', async () => {
	// 구간마다 도착·중간·끝 세 자리다. 중간 진행도를 바꿔도 촬영할 자리의 진행도와 시각은 같다.
	const rows = Array.from({ length: 7 }, (_, i) => ({
		id: 'row-' + i, scene: meta.id, sceneVersion: 2, seed: 1,
		props: { cards: [
			{ role: 'title', src: 'media:' + '9'.repeat(64), show: 0 },
			{ role: 'photo', src: 'media:' + String(i).repeat(64), show: 1 }
		] },
		beats: [{ at: 0.17 }, { at: 1 }]
	}));
	const source = async (segments: typeof rows) => {
		const deck = { v: 1, id: 'cards', title: '목록', canvas: { w: 1280, h: 720 }, theme: 'default', segments };
		const seen: string[] = [];
		const result = await thumbnailSource(current, { deck: 'cards', stop: '12' }, new URLSearchParams(), false, {
			open: async () => ({ opened: { ok: true, deck, warnings: [] }, derived: [] }),
			preview: previewDeck, expand: (data) => expandDeck(data, scenes),
			hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice(6)),
			hasMedia: async (hash) => { seen.push(hash); return true; }
		});
		if ('status' in result) throw new Error(result.message);
		return { signature: result.signature, cacheable: result.cacheable, seen };
	};
	const before = await source(rows);
	const prepared = [0, 1, 3, 4, 5];
	expect(before.seen).toEqual(prepared.map((i) => String(i).repeat(64)));
	expect(before.cacheable).toBe(true);
	for (const [i, row] of rows.entries()) {
		const beat = await source(rows.with(i, { ...row, beats: [{ at: 0.83 }, { at: 1 }] }));
		const photo = await source(rows.with(i, { ...row, props: { cards: [{ role: 'photo', src: PROBE_IMAGE, show: 1 }] } }));
		const old = await source(rows.with(i, { ...row, sceneVersion: 1 }));
		if (prepared.includes(i)) {
			expect(beat.signature, row.id).not.toBe(before.signature);
			expect(photo.signature, row.id).not.toBe(before.signature);
			expect(photo.seen).toEqual(before.seen.with(prepared.indexOf(i), PROBE_IMAGE.slice(6)));
			expect(old.cacheable).toBe(false);
			expect(old.seen).toEqual(before.seen.filter((hash) => hash !== String(i).repeat(64)));
		} else {
			expect([beat, photo, old]).toEqual([before, before, before]);
		}
	}
});
