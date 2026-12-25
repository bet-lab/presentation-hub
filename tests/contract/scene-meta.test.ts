// 장면 메타 계약. 만드는 쪽(scene-kit 의 sceneMeta)과 싣고 읽는 쪽(stage-build 의 세대 목록, deck-catalog 의 읽기, deck-editing 의 덱 검사,
// timeline 의 펴기, content-landing 의 hub scenes 응답)이 꼴을 따로 적는다. 여기서 여섯이 같은지 본다: 타입이 서로 대입되고, 실제로
// 빌드한 세대 목록의 meta 가 sceneMeta(def) 와 값도 열쇠 차례도 같으며, deck-catalog 가 그 목록을 받아 덱의 칸을 검사하고, timeline 이
// 그 목록으로 덱을 편다. 손으로 쓴 꼴 검사(stage 와 scene-check 의 isField)는 타입으로 볼 수 없어 실제 메타를 지나게 해 본다.
// build/ 없이 소스의 buildGeneration 을 이 프로세스에서 부른다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	number,
	sceneMeta,
	THEME_COLOR_NAMES,
	type FieldJson as KitFieldJson,
	type SceneDef,
	type SceneMetaJson as KitSceneMetaJson
} from '../../src/scene-kit/core.ts';
import { openDeck } from '../../src/apps/decks.server.ts';
import type { FieldJson as DeckFieldJson, SceneMetaJson as DeckSceneMetaJson } from '../../src/slices/deck-catalog/index.server.ts';
import type { FieldJson as EditFieldJson, SceneMetaJson as EditSceneMetaJson } from '../../src/slices/deck-editing/index.ts';
import { optionName } from '../../src/slices/deck-editing/inspector.client.ts';
import { readExperimentCommandResponse, type ExperimentCommandResponseJson } from '../../src/slices/content-landing/index.server.ts';
import { sceneMetasOf as checkedMetasOf } from '../../src/slices/scene-check/check.wire.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { readExpanderInput } from '../../src/slices/stage/index.ts';
import {
	buildGeneration,
	sceneMetasOf,
	type BuiltGenerationJson,
	type FieldJson,
	type SceneMetaJson
} from '../../src/slices/stage-build/index.server.ts';
import {
	expandDeck,
	type FieldJson as TimelineFieldJson,
	type SceneMetaJson as TimelineSceneMetaJson
} from '../../src/slices/timeline/index.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import fieldKinds from './scenes/sample-card--field-kinds/scene.ts';

// 두 쪽의 타입이 서로 대입된다. 한쪽만 고치면 svelte-check 가 여기서 실패한다
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameMeta: Same<KitSceneMetaJson, SceneMetaJson> = true;
const sameField: Same<KitFieldJson, FieldJson> = true;
const sameDeckMeta: Same<KitSceneMetaJson, DeckSceneMetaJson> = true;
const sameDeckField: Same<KitFieldJson, DeckFieldJson> = true;
const sameEditMeta: Same<KitSceneMetaJson, EditSceneMetaJson> = true;
const sameEditField: Same<KitFieldJson, EditFieldJson> = true;
const sameTimelineMeta: Same<KitSceneMetaJson, TimelineSceneMetaJson> = true;
const sameTimelineField: Same<KitFieldJson, TimelineFieldJson> = true;
type CommandMetaJson = Extract<ExperimentCommandResponseJson, { state: 'scenes' }>['scenes'][number];
const sameCommandMeta: Same<KitSceneMetaJson, CommandMetaJson> = true;
const sameCommandField: Same<KitFieldJson, CommandMetaJson['fields'][string]> = true;

// 빌드하는 장면의 선언. 허브의 장면, 시험용 내용의 장면, 이 시험의 장면
const declared = import.meta.glob<SceneDef>(['../../src/scenes/*/scene.ts', '../fixtures/content/scenes/*/scene.ts'], {
	eager: true,
	import: 'default'
});
const defs = new Map([...Object.values(declared), fieldKinds].map((def) => [def.id, def]));

const FIELD_KINDS = fileURLToPath(new URL('./scenes/sample-card--field-kinds/', import.meta.url));

let content: FixtureContent;
let cache: { dir: string; cleanup(): Promise<void> };
let built: BuiltGenerationJson;

beforeAll(async () => {
	content = await copyFixtureContent();
	await cp(FIELD_KINDS, join(content.root, 'scenes/sample-card--field-kinds'), { recursive: true });
	cache = await tempDir('ph-cache-');
	const result = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors.map((e) => [e.rule, e.scene]))}`);
	built = { dir: result.dir, manifest: result.manifest, themeErrors: result.themeErrors };
});

afterAll(async () => {
	await content?.cleanup();
	await cache?.cleanup();
});

describe('장면 메타 계약', () => {
	it('scene-kit, stage-build, deck-catalog, deck-editing, timeline, content-landing 이 적은 장면 메타의 타입이 같다', () => {
		expect([sameEditMeta, sameEditField, sameCommandMeta, sameCommandField]).toEqual([true, true, true, true]);
		expect([sameMeta, sameField, sameDeckMeta, sameDeckField, sameTimelineMeta, sameTimelineField]).toEqual([
			true,
			true,
			true,
			true,
			true,
			true
		]);
	});

	it('시험용 내용의 세대 목록에 장면마다 meta 가 있고 sceneMeta(def) 와 같다', async () => {
		const scenes = built.manifest.scenes;
		expect(Object.keys(scenes).sort()).toEqual([...defs.keys()].sort());
		expect(defs.size).toBeGreaterThanOrEqual(7);
		// 디스크의 manifest.json 을 읽는다. 읽는 쪽이 받는 것은 이 글이다
		const onDisk: unknown = JSON.parse(await readFile(join(built.dir, 'manifest.json'), 'utf8'));
		for (const [id, def] of defs) {
			const expected = sceneMeta(def);
			expect(scenes[id]?.meta, id).toEqual(expected);
			// 열쇠의 차례까지 같다(fields 는 선언한 차례)
			expect(JSON.stringify(scenes[id]?.meta), id).toBe(JSON.stringify(expected));
			expect(onDisk, id).toMatchObject({ scenes: { [id]: { meta: expected } } });
		}
	});

	it('칸의 아홉 종류와 고를 수 있는 열쇠가 약속한 JSON 꼴로 실린다', () => {
		expect(built.manifest.scenes['sample-card--field-kinds']?.meta).toEqual({
			id: 'sample-card--field-kinds',
			version: 2,
			name: '칸의 종류',
			kind: 'continuous',
			fields: {
				title: { kind: 'text', label: '제목', description: '장면 맨 위의 글입니다.' },
				cover: { kind: 'media', label: '표지', description: null, pixels: false },
				texture: { kind: 'media', label: '텍스처', description: null, pixels: true },
				count: { kind: 'number', label: '개수', description: null, unit: '개', min: 0, max: 12, step: 1 },
				ratio: { kind: 'number', label: '비율', description: null, unit: null, min: null, max: null, step: null },
				accent: { kind: 'color', label: '강조색', description: null, options: [...THEME_COLOR_NAMES] },
				align: { kind: 'select', label: '정렬', description: null, options: ['left', 'center', 'right'] },
				shown: { kind: 'boolean', label: '보이기', description: '끄면 그림을 숨깁니다.' },
				bullets: { kind: 'list', description: '위에서부터 보입니다.', item: { kind: 'text', label: '항목', description: null } },
				grid: {
					kind: 'list', description: null, item: {
						kind: 'list', description: null,
						item: { kind: 'number', label: '값', description: null, unit: null, min: -1, max: null, step: null }
					}
				},
				boxes: {
					kind: 'list', description: null, item: {
						kind: 'variant', label: '상자', description: null, tag: 'kind', cases: {
							text: {
								title: { kind: 'text', label: '글', description: null },
								bold: { kind: 'boolean', label: '굵게', description: null },
								appear: { kind: 'beat', label: '등장', description: '이때부터 보입니다.' }
							},
							video: { src: { kind: 'media', label: '영상', description: null, pixels: false } }
						}
					}
				}
			},
			anchors: ['title', 'cover'],
			beats: [0.25, 0.5, 1],
			beatDur: 600,
			continuable: true,
			variantOf: 'sample-card'
		});
		const fields = built.manifest.scenes['sample-card--field-kinds']?.meta['fields'];
		expect(Object.keys(typeof fields === 'object' && fields !== null ? fields : {})).toEqual([
			'title',
			'cover',
			'texture',
			'count',
			'ratio',
			'accent',
			'align',
			'shown',
			'bullets',
			'grid',
			'boxes'
		]);
	});

	it('허브 장면에서 고르는 값은 편집기에서 모두 우리말 이름으로 보인다', () => {
		/** 메뉴에 나오는 값. 갈래가 하나인 variant 는 고를 것이 없다 */
		const choices = (field: KitFieldJson): string[] => {
			switch (field.kind) {
				case 'select':
				case 'color':
					return [...field.options];
				case 'list':
					return choices(field.item);
				case 'variant': {
					const names = Object.keys(field.cases);
					return [...(names.length > 1 ? names : []), ...Object.values(field.cases).flatMap((fields) => Object.values(fields)).flatMap(choices)];
				}
				default:
					return [];
			}
		};
		const hub = Object.entries(declared).filter(([path]) => path.startsWith('../../src/scenes/')).map(([, def]) => sceneMeta(def));
		const seen = hub.flatMap((meta) => Object.values(meta.fields).flatMap(choices).map((value) => ({ scene: meta.id, value })));
		expect(seen).toContainEqual({ scene: 'free-layout', value: 'ellipse' });
		// 값 자체가 우리말이면 편집기의 이름표에 없어도 그대로 보인다
		expect(seen.filter(({ value }) => !/[가-힣]/.test(optionName(value)))).toEqual([]);
	});

	it('적지 않은 열쇠는 빠지지 않고 null·false·빈 배열·800 으로 채워진다', () => {
		expect(built.manifest.scenes['sample-card']?.meta).toEqual({
			id: 'sample-card',
			version: 1,
			name: '카드',
			kind: 'slide',
			fields: { title: { kind: 'text', label: '제목', description: null } },
			anchors: [],
			beats: null,
			beatDur: 800,
			continuable: false,
			variantOf: null
		});
	});

	it('sceneMetasOf 는 그 세대의 메타를 id 순으로 내고, 세대가 없으면 빈 목록이다', () => {
		const list = sceneMetasOf({ generation: built, lastBuild: null });
		expect(list.scenes.map((meta) => meta.id)).toEqual([...defs.keys()].sort());
		for (const meta of list.scenes) expect(meta, meta.id).toEqual(sceneMeta(defs.get(meta.id) ?? fieldKinds));
		expect(sceneMetasOf({ generation: null, lastBuild: null })).toEqual({ scenes: [] });
	});

	it('갈래가 비거나 판별 열쇠와 겹치거나 안쪽 선언이 깨지면 네 곳 모두 거절한다', async () => {
		const item = { kind: 'variant', label: '항목', description: null, tag: 'role', cases: { label: {} } } as const;
		const bad: unknown[] = [
			{ ...item, tag: '' },
			{ ...item, cases: {} },
			{ ...item, cases: { label: { role: { kind: 'beat', label: '등장', description: null } } } },
			{ ...item, cases: { label: { show: { kind: 'beat', label: '', description: null } } } },
			// 새 열쇠가 없거나 타입이 틀린 선언, 다른 종류의 열쇠를 가진 선언
			{ ...item, cases: { label: { show: { kind: 'boolean', label: '보이기' } } } },
			{ ...item, cases: { label: { show: { kind: 'boolean', label: '보이기', description: null, unit: null } } } },
			{ kind: 'number', label: '수', description: null, unit: 3, min: null, max: null, step: null },
			{ kind: 'text', label: '글', description: 3 }
		];
		const deck = {
			v: 1, id: 'bad-fields', title: '칸', canvas: { w: 1280, h: 720 }, theme: 'default',
			segments: [{ id: 'one', scene: fieldKinds.id, sceneVersion: 2, seed: 0, props: {}, beats: [] }]
		};
		for (const field of bad) {
			const meta = { ...sceneMeta(fieldKinds), fields: { items: { kind: 'list', description: null, item: field } } };
			const scenes = JSON.parse(JSON.stringify({ scenes: [meta] }));
			const entries = { [meta.id]: { js: '', css: [], preview: null, meta: scenes.scenes[0] } };
			const generation = { ...built, manifest: { ...built.manifest, scenes: entries } };
			expect(() => sceneMetasOf({ generation, lastBuild: null })).toThrow('장면 메타');
			await expect(openDeck({ contentRoot: content.root, id: deck.id, scenes })).rejects.toThrow('장면 메타');
			expect(readExpanderInput(deck, scenes)).not.toHaveProperty('deck');
			expect(checkedMetasOf(JSON.parse(JSON.stringify(generation.manifest))).scenes).toEqual([]);
			expect(() => expandDeck(deck, scenes)).toThrow('장면 메타');
		}
	});

	it('deck-catalog 는 세대의 장면 메타 목록을 받아, 아홉 종류의 칸을 모두 채운 구간을 경고 없이 연다', async () => {
		// 빌더가 실제로 낸 메타(sceneMetasOf)를 그대로 넘긴다. 둘의 꼴이 어긋나면 deck-catalog 가 목록을 읽지 못해 던진다
		const scenes = sceneMetasOf({ generation: built, lastBuild: null });
		const segment = {
			id: 'all-fields',
			scene: 'sample-card--field-kinds',
			sceneVersion: 2,
			seed: 0,
			props: {
				title: '제목',
				cover: `media:${'a'.repeat(64)}`,
				texture: `media:${'b'.repeat(64)}`,
				count: 12,
				ratio: -3.5,
				accent: THEME_COLOR_NAMES[0],
				align: 'right',
				shown: false,
				bullets: ['하나', '둘'],
				grid: [[-1, 0.5], []],
				boxes: [{ kind: 'text', title: '등장', bold: true, appear: 3 }, { kind: 'video', src: `media:${'c'.repeat(64)}` }]
			},
			beats: [{ at: 0.25 }, { at: 0.5 }, { at: 1 }]
		};
		const deck = { v: 1, id: 'field-kinds', title: '칸', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment] };
		// 손으로 쓴 두 꼴 검사(stage, scene-check)와 hub scenes 의 parser 가 설명·단위·켜기/끄기를 담은 실제 메타를 받는다
		expect(readExpanderInput(deck, scenes)).toEqual({ deck, scenes });
		expect(checkedMetasOf(JSON.parse(JSON.stringify(built.manifest))).scenes.map((meta) => meta.id).sort())
			.toEqual(scenes.scenes.map((meta: KitSceneMetaJson) => meta.id));
		expect(readExperimentCommandResponse({ state: 'scenes', commit: 'a'.repeat(40), scenes: scenes.scenes }))
			.toMatchObject({ scenes: scenes.scenes });
		await mkdir(join(content.root, 'decks/field-kinds'), { recursive: true });
		await writeFile(join(content.root, 'decks/field-kinds/deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
		expect(await openDeck({ contentRoot: content.root, id: 'field-kinds', scenes })).toEqual({ ok: true, deck, warnings: [] });
		// 칸 검사가 실제로 도는지: 고르기 밖의 값은 거절한다
		await writeFile(
			join(content.root, 'decks/field-kinds/deck.json'),
			JSON.stringify({ ...deck, segments: [{ ...segment, props: { ...segment.props, align: 'justify' } }] })
		);
		expect(await openDeck({ contentRoot: content.root, id: 'field-kinds', scenes })).toMatchObject({
			ok: false,
			errors: [{ rule: 'prop-field', path: '/segments/0/props/align' }]
		});
	});

	it('만드는 쪽이 받는 수의 끝(판과 beatDur 가 Number.MAX_SAFE_INTEGER, 수 칸의 범위가 ±Number.MAX_VALUE)을 읽는 쪽이 모두 받고, 그 너머는 만드는 쪽이 거절한다', async () => {
		const MAX = Number.MAX_SAFE_INTEGER;
		const def: SceneDef = {
			id: 'edge-card',
			version: MAX,
			name: '끝',
			kind: 'continuous',
			props: { n: number({ label: '수', min: -Number.MAX_VALUE, max: Number.MAX_VALUE, step: Number.MAX_VALUE }) },
			beats: [Number.MIN_VALUE, 1],
			beatDur: MAX,
			continuable: true,
			migrate: (props) => props
		};
		const edge = sceneMeta(def);
		// 세대 목록에 실린 메타를 stage-build 가 다시 읽는다
		const generation = { ...built, manifest: { ...built.manifest, scenes: { 'edge-card': { js: '', css: [], preview: null, meta: edge } } } };
		const scenes = sceneMetasOf({ generation, lastBuild: null });
		expect(scenes).toEqual({ scenes: [edge] });
		const deck = {
			v: 1,
			id: 'edge-numbers',
			title: '끝',
			canvas: { w: 1280, h: 720 },
			theme: 'default',
			segments: [{ id: 'one', scene: 'edge-card', sceneVersion: MAX, seed: 0, props: { n: Number.MAX_VALUE }, beats: [{ at: 1 }] }]
		};
		await mkdir(join(content.root, 'decks/edge-numbers'), { recursive: true });
		await writeFile(join(content.root, 'decks/edge-numbers/deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
		expect(await openDeck({ contentRoot: content.root, id: 'edge-numbers', scenes })).toEqual({ ok: true, deck, warnings: [] });
		const timeline = expandDeck(JSON.parse(JSON.stringify(deck)), JSON.parse(JSON.stringify(scenes)));
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.stops.map((s) => [s.at, s.dur])).toEqual([
			[0, 0],
			[MAX / 1000, MAX]
		]);
		// 읽는 쪽이 던지는 값은 만드는 쪽이 먼저 거절한다
		expect(() => sceneMeta({ ...def, version: 2 ** 53 })).toThrow('version');
		expect(() => sceneMeta({ ...def, beatDur: MAX + 2 })).toThrow('beatDur');
	});

	it('timeline 은 세대의 장면 메타 목록을 받아, 그 장면이 선언한 beatDur 로 기준 시각을 편다', () => {
		// 빌더가 실제로 낸 메타를 창 사이 메시지처럼 한 번 글로 썼다 읽어 넘긴다. 꼴이 어긋나면 timeline 이 목록을 읽지 못해 던진다
		const scenes = JSON.parse(JSON.stringify(sceneMetasOf({ generation: built, lastBuild: null })));
		const segment = (id: string, scene: string) => ({
			id,
			scene,
			sceneVersion: 1,
			seed: 0,
			props: {},
			beats: [{ at: 0.5 }, { at: 1 }]
		});
		const deck = {
			v: 1,
			id: 'beat-durations',
			title: '박자',
			canvas: { w: 1280, h: 720 },
			theme: 'default',
			// field-kinds 는 beatDur 600 을 적었고, sample-card 는 적지 않아 800 이다
			segments: [segment('declared', 'sample-card--field-kinds'), segment('default', 'sample-card')]
		};
		const timeline = expandDeck(deck, scenes);
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.segments.map((s) => s.sceneFound)).toEqual([true, true]);
		// 두 구간은 enter 가 없어 자르기로 들어오므로 도착 자리의 이동 시간이 0 이다
		expect(timeline.stops.map((s) => [s.segment, s.at, s.dur])).toEqual([
			[0, 0, 0],
			[0, 0.6, 600],
			[0, 1.2, 600],
			[1, 0, 0],
			[1, 0.8, 800],
			[1, 1.6, 800]
		]);
	});
});
