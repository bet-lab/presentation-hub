import { openedDeckMediaUses } from './media-refs.server.ts';
import type { OpenDeckJson, SceneMetaJson } from './ports.ts';
import { describe, expect, it } from 'vitest';
import { readDeckMediaRefs } from './media-refs.wire.ts';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

const deck = (segments: unknown): string => JSON.stringify({ v: 1, id: 'demo', title: '덱', segments });

describe('readDeckMediaRefs', () => {
	it('구간마다 props 가 가리키는 매체를 구간 차례로 모은다', () => {
		const refs = readDeckMediaRefs(
			deck([
				{ id: 'one', scene: 'two-column', props: { title: '그림', image: `media:${A}` } },
				{ id: 'two', scene: 'title', props: { title: '글' } },
				{ id: 'three', scene: 'pan-board', props: { clip: `media:${B}`, caption: '영상' } }
			])
		);
		expect(refs).toEqual([
			{ segment: 'one', sha256: A },
			{ segment: 'three', sha256: B }
		]);
	});

	it('목록과 객체 안에 든 참조도 적힌 차례로 모으고, 한 구간에서 겹친 것은 한 번만 적는다', () => {
		const refs = readDeckMediaRefs(
			deck([{ id: 'grid', props: { cells: [{ picture: `media:${B}` }, { picture: `media:${A}` }], cover: `media:${B}`, extra: { deep: [[`media:${C}`]] } } }])
		);
		expect(refs).toEqual([
			{ segment: 'grid', sha256: B },
			{ segment: 'grid', sha256: A },
			{ segment: 'grid', sha256: C }
		]);
	});

	it('쓰지 않는 버전이 가리키는 매체도 그 구간의 것으로 모은다', () => {
		const takes = [
			{ id: 'a', name: '첫 그림', scene: 'title', props: { image: `media:${B}`, cover: `media:${A}` } }, { id: 'b', name: '새 그림', use: true }, null
		];
		expect(readDeckMediaRefs(deck([{ id: 'one', props: { image: `media:${A}` }, takes }, { id: 'odd', props: {}, takes: 'x' }]))).toEqual([
			{ segment: 'one', sha256: A },
			{ segment: 'one', sha256: B }
		]);
	});

	it('매체 참조 꼴이 아닌 글은 세지 않는다', () => {
		const props = {
			a: `media:${A.toUpperCase()}`,
			b: `media:${A.slice(1)}`,
			c: `그림은 media:${A} 다`,
			d: A,
			e: 12,
			f: null,
			g: true
		};
		expect(readDeckMediaRefs(deck([{ id: 'none', props }]))).toEqual([]);
	});

	it('구간 id 를 글로 적지 않은 구간은 segment 가 null 이다. props 밖의 참조는 세지 않는다', () => {
		const refs = readDeckMediaRefs(deck([{ props: { image: `media:${A}` } }, { id: 7, props: { image: `media:${B}` } }, { id: 'notes', notes: `media:${C}` }]));
		expect(refs).toEqual([
			{ segment: null, sha256: A },
			{ segment: null, sha256: B }
		]);
	});

	it('구간 목록이 없거나 꼴이 다른 덱은 가리키는 매체가 없다', () => {
		for (const text of ['{}', '[]', 'null', '"글"', JSON.stringify({ segments: 'x' }), deck([null, 3, 'x', []])]) {
			expect(readDeckMediaRefs(text), text).toEqual([]);
		}
	});

	it('JSON 이 아닌 글은 null 이다', () => {
		for (const text of ['', '{ not json', `{"segments": [`]) expect(readDeckMediaRefs(text), text).toBeNull();
	});

	it('아주 깊게 겹친 값도 읽는다', () => {
		// 런타임의 JSON.stringify 재귀 한도와 무관하게 같은 깊이의 입력을 만든다.
		const nested = '['.repeat(5000) + JSON.stringify('media:' + A) + ']'.repeat(5000);
		const text = deck([{ id: 'deep', props: { nested: null } }]).replace('null', nested);
		expect(readDeckMediaRefs(text)).toEqual([{ segment: 'deep', sha256: A }]);
	});
});

describe('openedDeckMediaUses', () => {
	it('목록을 거듭 내려가고 한 군데라도 픽셀을 읽으면 앞 구간의 같은 원본에도 적용한다. 글 칸은 빼 둔다', () => {
		const scene = {
			id: 'grid', name: '그림', version: 1, kind: 'slide', anchors: [], beats: [], beatDur: 300, continuable: false, variantOf: null,
			fields: {
				caption: { kind: 'text', label: '글', description: null },
				image: { kind: 'media', label: '그림', description: null, pixels: false },
				textures: { kind: 'list', description: null, item: { kind: 'list', description: null, item: { kind: 'media', label: '무늬', description: null, pixels: true } } }
			}
		} satisfies SceneMetaJson;
		const common = { scene: 'grid', sceneVersion: 1, seed: 1, beats: [] };
		const opened: OpenDeckJson = {
			ok: true, warnings: [],
			deck: {
				v: 1, id: 'demo', title: '그림', canvas: { w: 1280, h: 720 }, theme: 'default',
				segments: [
					{ ...common, id: 'one', props: { caption: `media:${C}`, image: `media:${A}`, textures: [] } },
					{ ...common, id: 'two', props: { caption: '', image: `media:${B}`, textures: [[], [`media:${A}`]] } }
				]
			}
		};
		expect(openedDeckMediaUses(opened, { scenes: [scene] })).toEqual([
			{ ref: `media:${A}`, pixels: true },
			{ ref: `media:${B}`, pixels: false }
		]);
		for (const scenes of [[], [{ ...scene, version: 2 }]]) {
			expect(openedDeckMediaUses(opened, { scenes })).toEqual([C, A, B].map((sha) => ({ ref: `media:${sha}`, pixels: true })));
		}
		expect(openedDeckMediaUses({ ok: false, errors: [] }, { scenes: [] })).toEqual([]);
	});
});

it('제외한 구간만 쓰는 매체도 정리 대상에서 보호하고 같은 매체를 쓰는 포함 장을 구별한다', () => {
	const refs = readDeckMediaRefs(deck([
		{ id: 'one', skip: true, props: { image: 'media:' + A, clip: 'media:' + B } },
		{ id: 'two', props: { clip: 'media:' + B } }
	]));
	expect(refs).toEqual([{ segment: 'one', sha256: A, skipped: true }, { segment: 'one', sha256: B, skipped: true }, { segment: 'two', sha256: B }]);
});
