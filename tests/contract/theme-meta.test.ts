/** 라이브러리·요청·덱이 공개한 면과 테마의 파일 경계를 실제로 잇는다. */
import { copyFile, cp, link, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { readLibrary, readLibraryFolder } from '../../src/apps/library.server.ts';
import { openDeck } from '../../src/apps/decks.server.ts';
import type { SceneMetaListJson } from '../../src/slices/deck-catalog/index.server.ts';
import { decodeLibraryJson } from '../../src/slices/references/index.server.ts';
import { checkReference, formatReference, parseReference } from '../../src/slices/requests/index.ts';
import { themePath, themeUsage, type ThemeMeta } from '../../src/slices/themes/index.ts';
import {
	editTheme, introducedThemeIssues, readThemeFolder, readThemes, readThemesAt, type ThemeFile, type ThemeResult
} from '../../src/slices/themes/index.server.ts';
import { FIXTURE_CONTENT, HUB, tempDir } from '../helpers/build.ts';

const ports = { readLibrary, readLibraryFolder, decodeLibraryJson, checkReference };
const example = join(HUB, 'examples/content');
const group = 'reading-patterns';
const site = 'site-cellular-patterns';
const deck = 'deck-cellular-automata';
const id = 'default--dark';
const path = `themes/${id}/theme.json`;
const tokens = 'library/hub-tokens.json';
const source = { item: deck, piece: 'page-4', took: '표제의 자리' };
const line = { from: '제목', how: 'take', ours: '왼쪽', why: '축과 정렬' } as const;
const meta: ThemeMeta = {
	v: 1, id, name: '짙은 종이', status: 'candidate', set: group, derivedFrom: 'default',
	sources: [source, { item: 'taste-rule-30', piece: 'generations', took: '간격' }, { item: 'asset-rule-90', took: '규칙' }],
	reinterpret: [line, { ...line, how: 'drop', ours: '' }]
};
const bytes = (text: string) => new TextEncoder().encode(text);
const file = (path: string, value: unknown) => ({ path, bytes: bytes(JSON.stringify(value)) });
const css = (name: string) => ({ path: `themes/${name}/theme.css`, bytes: new Uint8Array() });
const theme = (name: string, change: object = {}) => [
	css(name), file(`themes/${name}/theme.json`, { ...meta, id: name, ...change })
];
function value<T>(result: ThemeResult<T>): T {
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

let library: ThemeFile[];
beforeAll(async () => {
	library = value(await readLibraryFolder(example)).filter((entry) => entry.path !== tokens);
});

it('공개 예제의 라이브러리와 테마를 디스크와 고정 파일에서 똑같이 연다', async () => {
	const folder = await readThemesAt(example, ports);
	expect(folder.issues).toEqual([]);
	expect(folder.themes.map((row) => row.meta.id)).toContain('default');
	const input = [...value(await readLibraryFolder(example)), ...value(await readThemeFolder(example))];
	expect(readThemes(input.reverse(), ports)).toEqual(folder);
	const previous = await readThemesAt(FIXTURE_CONTENT, ports);
	expect(previous.issues).toEqual([]);
	expect(previous.themes).toEqual(expect.arrayContaining(['plain', 'with-font'].map((name) => ({
		path: themePath(name), bytes: null,
		meta: { v: 1, id: name, name, status: 'adopted', sources: [], reinterpret: [] }
	}))));
});

it('예제 묶음·조각과 덱의 변형 테마가 참조 글 복사·판독과 역산을 거쳐 같은 대상으로 돌아온다', () => {
	const result = readThemes([...library, ...theme(id)], ports);
	expect(result.issues).toEqual([]);
	const refs = value(readLibrary(library));
	const catalog = { items: refs.targets, sets: refs.sets.map((set) => set.id), themes: result.themes.map((row) => row.meta.id) };
	for (const target of [{ theme: id }, { set: group }, { item: deck, piece: source.piece }]) {
		const text = formatReference(target);
		expect(parseReference(text)).toEqual(target);
		expect(checkReference(parseReference(text), catalog)).toBeNull();
	}
	expect(formatReference({ theme: id })).toBe('theme:default--dark');
	const used = themeUsage(result.themes.map((row) => row.meta), refs.items, [{ id: 'variant-theme', theme: id }]);
	expect(used.find((row) => row.item === deck)).toEqual({
		item: deck, themes: [{ id, direct: true, via: ['asset-rule-90'] }], decks: ['variant-theme']
	});
	expect(used.find((row) => row.item === site)?.themes).toEqual([{ id, direct: false, via: ['taste-rule-30'] }]);
});

it('첫 저장 전에는 파일이 없다. 저장 후보를 적용하고 은퇴시켜도 기존 덱은 같은 테마로 열린다', async () => {
	const tmp = await tempDir('ph-theme-');
	try {
		const dir = join(tmp.dir, 'themes', id);
		const decks = join(HUB, 'tests/contract/decks');
		const scenes: SceneMetaListJson = JSON.parse(await readFile(join(decks, 'scenes.json'), 'utf8'));
		const open = () => openDeck({ contentRoot: tmp.dir, id: 'variant-theme', scenes });
		await mkdir(dir, { recursive: true });
		await mkdir(join(tmp.dir, 'decks/variant-theme'), { recursive: true });
		await copyFile(join(decks, 'accept/variant-theme.json'), join(tmp.dir, 'decks/variant-theme/deck.json'));
		await copyFile(join(FIXTURE_CONTENT, 'themes/plain/theme.css'), join(dir, 'theme.css'));
		const before = await open();
		expect(before).toMatchObject({ ok: true, deck: { theme: id } });
		const catalog = await readThemesAt(tmp.dir, ports);
		expect(catalog.themes.find((row) => row.path === path)).toMatchObject({ bytes: null, meta: { status: 'adopted' } });
		const patch = bytes('{"status":"retired","marks":{"note":"보존"}}');
		for (const other of ['default', 'missing', '../default']) expect(editTheme(catalog, other, patch, decodeLibraryJson).ok).toBe(false);
		const written = value(editTheme(catalog, id, patch, decodeLibraryJson));
		expect(written.path).toBe(path);
		await expect(readFile(join(tmp.dir, path))).rejects.toMatchObject({ code: 'ENOENT' });
		await writeFile(join(tmp.dir, path), written.bytes);
		const after = await readThemesAt(tmp.dir, ports);
		expect(after.issues).toEqual([]);
		expect(after.themes.find((row) => row.path === path)).toEqual({
			path, bytes: written.bytes,
			meta: { v: 1, id, name: id, status: 'retired', sources: [], reinterpret: [], marks: { note: '보존' } }
		});
		expect(await open()).toEqual(before);
	} finally {
		await tmp.cleanup();
	}
});

it('상태와 판정만 바꿀 때 이스케이프한 키·출처·재해석·계보·줄 끝과 원본 바이트를 보존한다', () => {
	const text = JSON.stringify(meta, null, '  ').replaceAll('\n', '\r\n').replace('"status"', '"st\\u0061tus"') + '\r\n';
	const original = { path, bytes: bytes(text) };
	const read = (current: ThemeFile) => readThemes([...library, css(id), current], ports);
	const catalog = read(original);
	expect(catalog.issues).toEqual([]);
	const edited = value(editTheme(catalog, id, bytes('{"status":"adopted"}'), decodeLibraryJson));
	expect(edited.bytes).toEqual(bytes(text.replace('"candidate"', '"adopted"')));
	const marked = value(editTheme(read(edited), id, bytes('{"marks":{"like":true,"reasons":["여백"],"note":"간격"}}'), decodeLibraryJson));
	const result = read(marked);
	expect(result.issues).toEqual([]);
	const update = value(editTheme(result, id, bytes('{"marks":{"like":false}}'), decodeLibraryJson));
	expect(read(update).themes.find((row) => row.path === path)?.meta).toEqual({
		...meta, status: 'adopted', marks: { like: false, reasons: [], note: '간격' }
	});
	expect(original.bytes).toEqual(bytes(text));
	expect(catalog.themes.find((row) => row.path === path)?.bytes).toEqual(original.bytes);
	for (const invalid of ['{"status":"retired","marks":{"like":false,"like":true}}', '{"marks":{"reasons":["그 밖"]}}', '{"favorite":true}']) {
		expect(editTheme(catalog, id, bytes(invalid), decodeLibraryJson).ok).toBe(false);
	}
});

it.each([
	[{ set: 'absent' }, '/set'], [{ sources: [{ ...source, item: 'site-gone' }] }, '/sources/0/item'],
	[{ sources: [{ ...source, piece: 'page-999' }] }, '/sources/0/piece'],
	[{ sources: [{ ...source, item: site }] }, '/sources/0/piece'],
	[{ derivedFrom: 'missing' }, '/derivedFrom'], [{ derivedFrom: id }, '/derivedFrom'],
	[{ marks: { like: true, reasons: ['가독성'] } }, '/marks/reasons/0']
] as const)('고정 판의 잘못된 참조를 짚고 정상 행을 유지한다 (%j)', (change, pointer) => {
	const result = readThemes([...library, ...theme(id, change), ...theme('valid')], ports);
	expect(result.issues).toMatchObject([{ file: path, path: pointer }]);
	expect(result.themes.map((row) => row.meta.id)).toEqual(['default', 'valid']);
	expect(editTheme(result, id, bytes('{"status":"adopted"}'), decodeLibraryJson).ok).toBe(false);
});

it('이전 판과 파일·칸·규칙이 같아도 진술의 잘못된 근거가 바뀌면 새 오류다', () => {
	const name = 'library/statements/test.json';
	const entry = (from: string) => [...library, file(name, {
		id: 'test', v: 1, text: '축을 먼저 읽는다', basis: 'guess', from, state: 'open'
	})];
	const before = entry('theme:missing');
	const after = entry('theme:another');
	expect(readThemes(before, ports).issues).toEqual(readThemes(after, ports).issues);
	expect(introducedThemeIssues(before, entry('theme:missing'), ports)).toEqual([]);
	expect(introducedThemeIssues(before, after, ports)).toMatchObject([
		{ file: name, path: '/from', rule: 'missing-theme' }
	]);
});

it('아직 CSS가 없는 메타의 다른 칸이 깨져 있어도 이번에 끊긴 출처만 짚는다', () => {
	const draft = file('themes/draft/theme.json', {
		...meta, id: 'draft', sources: [{}, { item: site, took: '간격' }]
	});
	const item = library.find(({ path }) => path === 'library/items/' + site + '.json');
	if (!item) throw new Error('참고 사이트 원문이 필요하다');
	expect(introducedThemeIssues([draft, item], [draft], ports))
		.toMatchObject([{ file: draft.path, path: '/sources/1/item', rule: 'theme-source' }]);
});

it('순환 계보와 끊긴 계보에 매달린 행을 제외한다. 입력 순서는 판정에 영향을 주지 않는다', () => {
	const files = [
		...library, ...theme('a', { derivedFrom: 'b' }), ...theme('b', { derivedFrom: 'c' }),
		...theme('c', { derivedFrom: 'b' }), ...theme('valid', { derivedFrom: 'plain' }), css('plain')
	];
	const result = readThemes(files, ports);
	expect(result.issues.map(({ rule }) => rule)).toEqual(['missing-theme', 'theme-cycle', 'theme-cycle']);
	expect(result.themes.map((row) => row.meta.id)).toEqual(['default', 'plain', 'valid']);
	expect(readThemes([...files].reverse(), ports)).toEqual(result);
});

it('거절한 진술과 열린 진술의 상태를 유지하고 진술의 근거와 항목의 from을 같은 판에서 확인한다', () => {
	const statement = { id: 'test', v: 1, text: '축을 먼저 읽는다', basis: 'guess', scope: group, from: id };
	const name = 'library/statements/test.json';
	const files = [...library, ...theme(id)];
	for (const state of ['rejected', 'open', 'confirmed']) {
		const input = [...files, file(name, { ...statement, state })];
		expect(readThemes(input, ports).issues).toEqual([]);
		expect(value(readLibrary(input.filter((entry) => entry.path.startsWith('library/')))).statements)
			.toContainEqual({ ...statement, state });
	}
	for (const from of ['site-gone', 'missing--blue', 'theme:missing']) {
		expect(readThemes([...files, file(name, { ...statement, state: 'open', from })], ports).issues)
			.toContainEqual(expect.objectContaining({ file: name, path: '/from' }));
	}
	const withoutSite = files.filter((entry) => entry.path !== `library/items/${site}.json`);
	expect(readThemes(withoutSite, ports).issues).toContainEqual(expect.objectContaining({
		file: 'library/items/taste-rule-30.json', path: '/from'
	}));
});

it('취향 캔버스가 사라지면 그 출처와 묶음을 거절하고 다른 항목에만 기댄 테마는 남긴다', () => {
	const missing = 'library/taste/rule-30/index.html';
	const files = library.filter((entry) => entry.path !== missing);
	const unaffected = theme('separate', { set: undefined, sources: [source] });
	const result = readThemes([...files, ...theme(id), ...unaffected], ports);
	expect(result.issues).toContainEqual(expect.objectContaining({ file: missing, rule: 'canvas-missing' }));
	expect(result.issues).toContainEqual(expect.objectContaining({ file: path, path: '/sources/1/item' }));
	expect(result.issues).toContainEqual(expect.objectContaining({ file: path, path: '/set' }));
	expect(result.themes.map((row) => row.meta.id)).toEqual(['default', 'separate']);
	expect(editTheme(result, 'separate', bytes('{"status":"adopted"}'), decodeLibraryJson)).toEqual({
		ok: false, issues: result.issues
	});
});

it('까닭 목록이 달라지면 현재 판의 선택을 다시 확인한다', () => {
	const marked = theme(id, { marks: { like: true, reasons: ['여백'] } });
	const original = readThemes([...library, ...marked], ports);
	expect(original.issues).toEqual([]);
	const changed = library.map((entry) => entry.path === 'library/reasons.json'
		? file(entry.path, { v: 1, like: [], dislike: ['여백'] }) : entry);
	expect(readThemes([...changed, ...marked], ports).issues).toContainEqual(expect.objectContaining({
		file: path, path: '/marks/reasons/0', rule: 'unknown-reason'
	}));
});

it('허브 토큰에는 같은 조각과 재해석을 검사하되 테마나 쓰인 곳을 더하지 않는다', () => {
	const good = { sources: [source], reinterpret: [line] };
	const result = readThemes([...library, file(tokens, good)], ports);
	expect(result.issues).toEqual([]);
	expect(result.themes.map((row) => row.meta.id)).toEqual(['default']);
	for (const [change, pointer] of [
		[{ sources: [{ ...source, piece: 'page-999' }] }, '/sources/0/piece'],
		[{ reinterpret: [{ ...line, how: 'drop' }] }, '/reinterpret/0/ours'],
		[{ v: 2 }, '/v'], [{ marks: {} }, '/marks']
	] as const) {
		expect(readThemes([...library, file(tokens, { ...good, ...change })], ports).issues)
			.toMatchObject([{ file: tokens, path: pointer }]);
	}
});

it('테마로 열 수 없는 파일과 허브 토큰이 적은 출처도 센다. 읽지 못한 파일은 경로를 알리고 나머지는 그대로 센다', () => {
	const cited = [{ item: deck }];
	/** 항목은 맞고 조각과 까닭이 틀린 출처다. */
	const torn = { item: deck, piece: '', took: 3 };
	const { origins, issues } = readThemes([
		...library, file(tokens, { sources: [torn, { item: '../x' }], reinterpret: 1 }), file('themes/bare/theme.json', { sources: [torn] }),
		css('ink'), file('themes/ink/theme.json', { name: '먹', set: group, status: '모름', sources: [source] }), file('themes/_draft/theme.json', { sources: [source] }),
		file('themes/Ink/theme.json', { sources: [source] }), file('themes/.work/theme.json', { sources: 1 })
	], ports);
	expect(issues).not.toEqual([]);
	expect(origins).toEqual({
		themes: [
			{ path: 'themes/Ink/theme.json', name: 'Ink', sources: cited }, { path: 'themes/bare/theme.json', name: 'bare', sources: cited },
			{ path: 'themes/ink/theme.json', name: '먹', set: group, sources: cited }
		],
		tokens: [...cited, { item: '../x' }], unread: null
	});
	expect(readThemes([...library, file(tokens, { source: [source], reinterpret: [] })], ports).origins.unread).toBe(tokens);
	// 이름이 틀린 폴더도 읽지 못했으면 알린다. 출처의 항목이나 묶음을 알아볼 수 없는 파일도 무엇을 쓰는지 모르는 것이다.
	for (const [name, text] of [
		['ink', '{"sources":[],"sources":[]}'], ['Ink', '{'], ['ink', '[]'], ['ink', '{"name":"먹"}'], ['ink', '{"sources":{}}'], ['ink', '{"sources":[{"itme":"a"}]}'], ['ink', '{"sources":[],"set":3}']
	]) {
		const broken = { path: `themes/${name}/theme.json`, bytes: bytes(text) };
		expect(readThemes([...library, file(tokens, { sources: [source] }), broken], ports).origins, text).toEqual({ themes: [], tokens: cited, unread: broken.path });
	}
});

it('중복 경로와 중복 JSON 키, 잘못된 UTF-8, 빈 파일을 부재로 바꾸지 않는다', () => {
	for (const entries of [
		[file(path, meta), file(path, meta)], [{ path, bytes: new Uint8Array() }], [{ path, bytes: Uint8Array.of(255) }],
		[{ path, bytes: bytes('{"v":1,"\\u0076":1}') }]
	]) {
		const result = readThemes([...library, css(id), ...entries], ports);
		expect(result.issues).toMatchObject([{ file: path, path: '' }]);
		expect(result.themes.map((row) => row.meta.id)).toEqual(['default']);
	}
	expect(readThemes([...library, { path: tokens, bytes: bytes('{"sources":[],"sources":[]}') }], ports).issues)
		.toMatchObject([{ file: tokens, rule: 'duplicate-key' }]);
});

it('테마 뿌리의 안내 파일과 숨김·초안 폴더는 목록에서 뺀다. 유효한 이름 아래의 메타는 계속 검사한다', () => {
	const ignored = ['README.md', '.DS_Store', '.gitkeep', '_draft/theme.css', '_draft/theme.json', '.work/theme.json'];
	const files = [...library, ...theme(id), ...ignored.map((name) => file('themes/' + name, {}))];
	const valid = readThemes(files, ports);
	expect(valid.issues).toEqual([]);
	expect(valid.themes.map((row) => row.meta.id)).toEqual(['default', id]);
	expect(readThemes([...files, css('draft'), file('themes/draft/theme.json', {})], ports).issues)
		.toContainEqual(expect.objectContaining({ file: 'themes/draft/theme.json', rule: 'theme-format' }));
});

it.each([
	'themes/theme.json', 'themes/theme.css', 'themes/_draft/../theme.json', 'themes/.work/../theme.css',
	'themes/../theme.json', 'themes/bad--x--y/theme.css', 'themes/a/b/theme.json', 'themes/a/Theme.json',
	'themes/a\\b/theme.css', 'themes/default/theme.json', 'themes/default/theme.css', '/themes/a/theme.json',
	'themes/only-meta/theme.json'
])('잘못된 파일을 가리키는 경로를 보정하지 않는다 (%s)', (name) => {
	const result = readThemes([file(name, meta)], ports);
	expect(result.issues).toMatchObject([{ file: name }]);
	expect(result.themes.map((row) => row.meta.id)).toEqual(['default']);
});

it('디스크의 링크는 따라가지 않는다. 읽지 못한 파일이 있어도 다른 행의 검사는 끝낸다', async () => {
	const tmp = await tempDir('ph-theme-path-');
	try {
		await cp(join(example, 'library'), join(tmp.dir, 'library'), { recursive: true });
		for (const name of ['shared', 'linked', 'good']) {
			await mkdir(join(tmp.dir, 'themes', name), { recursive: true });
			await writeFile(join(tmp.dir, 'themes', name, 'theme.css'), '');
		}
		const target = join(tmp.dir, 'outside');
		await writeFile(target, JSON.stringify(meta));
		await link(target, join(tmp.dir, 'themes/shared/theme.json'));
		await symlink(target, join(tmp.dir, 'themes/linked/theme.json'));
		await symlink(join(tmp.dir, 'themes/good'), join(tmp.dir, 'themes/alias'));
		await symlink(target, join(tmp.dir, 'themes/README.md'));
		await symlink(join(tmp.dir, 'themes/good'), join(tmp.dir, 'themes/_draft'));
		const result = await readThemesAt(tmp.dir, ports);
		expect(result.issues.map((problem) => problem.file)).toEqual([
			'themes/README.md', 'themes/_draft', 'themes/alias', 'themes/linked/theme.json', 'themes/shared/theme.json'
		]);
		expect(result.themes.map((row) => row.meta.id)).toEqual(['default', 'good']);
		expect((await readThemeFolder(tmp.dir)).ok).toBe(false);
	} finally {
		await tmp.cleanup();
	}
});

it('테마 판정을 바꿔도 언어와 순서가 남고 모르는 열쇠가 있으면 저장하지 않는다', () => {
	const read = (change: object) => readThemes([...library, ...theme(id, change)], ports);
	const languages = ['en', 'ko'];
	const edited = value(editTheme(read({ languages }), id, bytes('{"status":"adopted"}'), decodeLibraryJson));
	expect(JSON.parse(new TextDecoder().decode(edited.bytes))).toEqual({ ...meta, languages, status: 'adopted' });
	for (const change of [{ languages: [] }, { languages: ['ko', 'ko'] }, { languages: ['mixed'] }, { future: true }]) {
		const result = read(change);
		expect(result.issues[0].message.includes('업데이트')).toBe('future' in change);
		expect(editTheme(result, id, bytes('{"status":"adopted"}'), decodeLibraryJson).ok).toBe(false);
	}
});
