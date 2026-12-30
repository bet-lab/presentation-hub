/** 실제 덱·참고·테마가 내는 목록을 받아 파일과 참조 글의 대상이 같은지 확인한다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readLibrary, readLibraryFolder } from '../../src/apps/library.server.ts';
import { openDeckText, readDeckShape, type SceneMetaListJson } from '../../src/slices/deck-editing/index.server.ts';
import { decodeLibraryJson } from '../../src/slices/references/index.server.ts';
import {
	checkReference, checkRequestTarget, formatReference, formatRequest, parseReference, readRequest,
	validateRequest, type RequestCatalogJson, type RequestTargetPorts
} from '../../src/slices/requests/index.ts';
import { readThemesAt } from '../../src/slices/themes/index.server.ts';

const id = 'a44e2488-55dd-4a2a-a809-64afbe6a0517';
const request = { id, at: '2026-12-22T00:00:00Z', text: '글자를 키워 주세요.', status: 'open' };
const file = `library/requests/${id}.json`;
const example = join(import.meta.dirname, '../../examples/content');

/** 다른 슬라이스의 공개 JSON을 그대로 포트에 넣는다. 파일 읽기 오류를 빈 목록으로 다루지 않는다. */
async function exampleCatalog(): Promise<RequestCatalogJson> {
	const folder = await readLibraryFolder(example);
	if (!folder.ok) throw new Error(JSON.stringify(folder.issues));
	const library = readLibrary(folder.value);
	if (!library.ok) throw new Error(JSON.stringify(library.issues));
	const themes = await readThemesAt(example, { readLibrary, readLibraryFolder, decodeLibraryJson, checkReference });
	expect(themes.issues).toEqual([]);
	return {
		workspace: null, decks: [], scenes: [], items: library.value.targets,
		sets: library.value.sets.map((group) => group.id), themes: themes.themes.map(({ meta }) => meta.id)
	};
}

it('참조 글 네 형식이 실제 쪽과 측정값, template, 묶음과 테마를 요청 파일까지 보존한다', async () => {
	const ports: RequestTargetPorts = { readRequestCatalog: exampleCatalog };
	const catalog = await ports.readRequestCatalog(null);
	for (const text of [
		'item:asset-rule-90', 'item:taste-rule-30/generations', 'set:reading-patterns', 'theme:night-field',
		...['palette', 'type', 'layout', 'chart', 'page-4'].map((piece) => 'item:deck-cellular-automata/' + piece)
	]) {
		const target = parseReference(text);
		expect(checkReference(target, catalog), text).toBeNull();
		const checked = validateRequest(null, file, { ...request, target }, catalog);
		if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
		const decoded = decodeLibraryJson(file, new TextEncoder().encode(formatRequest(checked.value)));
		if (!decoded.ok) throw new Error(JSON.stringify(decoded.issues));
		const loaded = readRequest(file, decoded.value);
		expect(loaded).toStrictEqual(checked);
		expect(loaded.ok && formatReference(loaded.value.target)).toBe(text);
	}
	for (const text of ['item:deck-cellular-automata/generations', 'item:taste-rule-30/page-1', 'item:deck-cellular-automata/page-900']) {
		const target = parseReference(text);
		expect(checkReference(target, catalog)).toMatchObject({ path: '/piece' });
		expect(validateRequest(null, file, { ...request, target }, catalog)).toMatchObject({
			ok: false, issues: [{ path: '/target/piece' }]
		});
	}
});

it('답을 다시 쓸 때 같은 파일의 대상과 시각을 보존하며 중복 키나 깨진 UTF-8은 디코더가 막는다', async () => {
	const catalog = await exampleCatalog();
	const target = { set: 'reading-patterns' };
	const source = { ...request, target };
	const raw = JSON.stringify(source);
	for (const bad of [
		new Uint8Array([0xff]), new TextEncoder().encode(raw.replace('"status"', '"sta\\u0074us":"done","status"')),
		new TextEncoder().encode(raw.replace('"set"', '"set":"other","set"'))
	]) expect(decodeLibraryJson(file, bad).ok).toBe(false);
	const old = validateRequest(null, file, source, catalog);
	if (!old.ok) throw new Error(JSON.stringify(old.issues));
	const reply = { ...old.value, status: 'done', reply: '조정했습니다.' };
	const result = validateRequest(null, file, reply, catalog);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	expect(JSON.parse(formatRequest(result.value))).toStrictEqual({ ...source, status: 'done', reply: reply.reply });
});

it('덱이 내는 실제 구간별 멈춤점만 쓰고 이어지는 구간의 도착과 장면 목록을 구분한다', async () => {
	const fixture = join(import.meta.dirname, 'decks');
	const scenes: SceneMetaListJson = JSON.parse(await readFile(join(fixture, 'scenes.json'), 'utf8'));
	const text = await readFile(join(fixture, 'accept/nine-stops.json'), 'utf8');
	const opened = openDeckText({ id: 'nine-stops', text }, scenes);
	if (!opened.ok) throw new Error(JSON.stringify(opened));
	const shape = readDeckShape(text, { id: 'nine-stops' });
	if (!shape.ok) throw new Error(JSON.stringify(shape));
	expect(shape.deck).toStrictEqual(opened.deck);
	const catalog: RequestCatalogJson = { workspace: 'draft', decks: [shape.deck],
		scenes: scenes.scenes.map((scene) => scene.id), items: [], sets: [], themes: [] };
	const scope = { workspace: catalog.workspace, deck: opened.deck.id };
	const path = `decks/nine-stops/requests/${id}.json`;
	for (const target of [{ segment: 'river-a', beat: 0.6 }, { segment: 'river-b' }, { segment: 'river-b', beat: 1 }, { scene: 'map-pan' }]) {
		expect(checkRequestTarget(scope, target, catalog)).toBeNull();
		expect(validateRequest('draft', path, { ...request, target }, catalog).ok).toBe(true);
		expect(formatReference(target)).toBeNull();
	}
	expect(checkRequestTarget(scope, { segment: 'river-b', beat: 0.6 }, catalog)).toMatchObject({ path: '/beat' });
	// 목록을 읽지 못한 판이다. 덱의 구간은 확인하고, 그 목록에서 찾는 대상은 없다고 하지 않는다
	const unread: RequestCatalogJson = { ...catalog, scenes: [], unread: ['장면', '참고'] };
	expect(checkRequestTarget(scope, { segment: 'river-a', beat: 0.6 }, unread)).toBeNull();
	expect(checkRequestTarget(scope, { segment: 'gone' }, unread)).toMatchObject({ path: '/segment' });
	const library = { ...scope, deck: null };
	for (const [at, target, list] of [[scope, { scene: 'map-pan' }, '장면'], [library, { item: 'asset-grid' }, '참고'], [library, { set: 'reading' }, '참고']] as const) {
		expect(checkRequestTarget(at, target, unread)?.message).toBe(`${list} 목록을 읽지 못해 대상을 확인할 수 없다`);
	}
	expect(checkRequestTarget(library, { item: 'asset-grid' }, { ...unread, unread: ['장면'] })).toMatchObject({ path: '/item' });
});

it('공개 덱의 같은 값인 두 점은 범주가 뒤바뀌면 원래 포인터에 그대로 저장할 수 없다', async () => {
	const opened = readDeckShape(await readFile(join(example, 'decks/pages/deck.json'), 'utf8'), { id: 'pages' });
	if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
	const slide = opened.deck.segments.find(({ id }) => id === 'density');
	if (!slide) throw new Error('공개 덱에 밀도 차트가 없습니다.');
	const { values, categories } = slide.props;
	if (!Array.isArray(values) || !Array.isArray(values[0]) || !Array.isArray(categories)) throw new Error('차트의 자료가 없습니다.');
	expect(values[0].slice(1, 3)).toEqual([52.7, 52.7]);
	const mark = {
		n: 1, region: { x: 343, y: 342, w: 11, h: 11 },
		object: { name: '점', id: '1-2', from: '/values/0/1', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' } }
	};
	const target = { segment: slide.id, marks: [mark] };
	const path = `decks/pages/requests/${id}.json`;
	const catalog = { workspace: null, decks: [opened.deck], scenes: ['chart'], items: [], sets: [], themes: [] };
	const input = { ...request, target };
	expect(validateRequest(null, path, input, catalog)).toEqual({ ok: true, value: input });
	const changed = { ...slide, props: { ...slide.props, categories: [categories[0], categories[2], categories[1], ...categories.slice(3)] } };
	const after = { ...catalog, decks: [{ ...opened.deck, segments: [changed] }] };
	expect(validateRequest(null, path, input, after)).toMatchObject({
		ok: false, issues: [{ path: '/target/marks/0/object/from', message: expect.stringContaining('①') }]
	});
	expect(readRequest(path, input)).toEqual({ ok: true, value: input });
});
