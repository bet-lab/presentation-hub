import { describe, expect, it } from 'vitest';
import { ForbiddenApi, HubInternalImport, ImportOutsideSceneRoot, SceneDefinitionInvalid } from './build.model.ts';
import {
	ApiName,
	ContentPackage,
	ContentPackageFile,
	ContentScenes,
	ContentThemes,
	Detail,
	HubScenes,
	HubThemes,
	ImportSpec,
	SceneName,
	SourcePath,
	TrackedPath,
	type ManifestJson
} from './generation.values.ts';
import {
	buildEventOf,
	buildMessage,
	deckNotChosen,
	embedPage,
	generationSummary,
	playerBoot,
	greeting,
	readBuildJson,
	readManifestJson,
	readSceneMetaJson,
	rejectionsJson,
	sceneMetasOf,
	type GenerationsJson,
	startStopOf,
	withBoot,
	withTitle,
	type PlayerBootJson,
	type SceneMetaJson
} from './generation.wire.ts';
import { generationId } from './scene-source.server.ts';
import { editorScreen, stageScreen as screen } from './screen.server.ts';

const stageScreen = (current: GenerationsJson) => screen(current, () => null);

const tracked = (base: 'hub-src' | 'content', relative: string): TrackedPath => {
	const parsed = TrackedPath.parse(base, relative);
	if (parsed === null) throw new Error(`세대에 드는 경로가 아니다: ${relative}`);
	return parsed;
};

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('TrackedPath.parse', () => {
	it('TrackedPath.parse 는 scenes/a/Scene.svelte 와 themes 를 받고 scenes/.tmp/x, scenes/a/node_modules/y, decks/demo/deck.json 에는 null 을 준다', () => {
		const scene = TrackedPath.parse('content', 'scenes/a/Scene.svelte');
		expect(scene?.root).toBeInstanceOf(ContentScenes);
		expect(scene?.path).toBe('a/Scene.svelte');

		const themes = TrackedPath.parse('content', 'themes');
		expect(themes?.root).toBeInstanceOf(ContentThemes);
		expect(themes?.path).toBe('');

		expect(TrackedPath.parse('content', 'scenes/.tmp/x')).toBeNull();
		expect(TrackedPath.parse('content', 'scenes/a/node_modules/y')).toBeNull();
		expect(TrackedPath.parse('content', 'decks/demo/deck.json')).toBeNull();
	});

	it('허브 src 의 두 뿌리와 내용의 package.json·잠금 파일을 가른다', () => {
		expect(TrackedPath.parse('hub-src', 'scenes/title/scene.ts')?.root).toBeInstanceOf(HubScenes);
		expect(TrackedPath.parse('hub-src', 'themes/plain/theme.css')?.root).toBeInstanceOf(HubThemes);
		expect(TrackedPath.parse('content', 'themes/plain/theme.json')).toBeNull();
		expect(TrackedPath.parse('hub-src', 'themes/plain/theme.json')).toBeNull();
		expect(TrackedPath.parse('content', 'package.json')?.root).toBeInstanceOf(ContentPackage);
		expect(TrackedPath.parse('content', 'pnpm-lock.yaml')?.root).toBeInstanceOf(ContentPackage);
		// 허브에서는 package.json 이 세대에 드는 경로가 아니다(허브의 판으로 본다)
		expect(TrackedPath.parse('hub-src', 'package.json')).toBeNull();
		expect(TrackedPath.parse('hub-src', 'slices/stage/index.ts')).toBeNull();
		expect(TrackedPath.parse('content', 'node_modules/.hub-install-hash')).toBeNull();
		expect(TrackedPath.parse('content', '.DS_Store')).toBeNull();
		expect(TrackedPath.parse('content', '../scenes/a.ts')).toBeNull();
		expect(TrackedPath.parse('content', '/abs/scenes/a.ts')).toBeNull();
		// 윈도의 구분자도 같은 경로로 읽는다
		expect(TrackedPath.parse('content', 'scenes\\a\\Scene.svelte')?.path).toBe('a/Scene.svelte');
	});

	it('내용 패키지 파일의 목록은 한 곳에 있다. 세대 id 에는 잠금 파일만, 설치 해시에는 둘 다 들고, 감시는 둘을 합쳐 본다', () => {
		const names = (files: readonly ContentPackageFile[]): string[] => files.map((file) => file.name);
		expect(names(ContentPackageFile.GENERATION_INPUTS)).toEqual(['pnpm-lock.yaml']);
		expect(names(ContentPackageFile.INSTALL_INPUTS)).toEqual(['package.json', 'pnpm-lock.yaml']);
		for (const file of [...ContentPackageFile.GENERATION_INPUTS, ...ContentPackageFile.INSTALL_INPUTS]) {
			expect(TrackedPath.parse('content', file.name)?.root).toBeInstanceOf(ContentPackage);
		}
		expect(TrackedPath.parse('content', 'package-lock.json')).toBeNull();
	});
});

describe('generationId', () => {
	const list = (folder: string) => [
		{ path: tracked('content', `scenes/${folder}/scene.ts`), bytes: bytes('export default 1;\n') },
		{ path: tracked('content', `scenes/${folder}/Scene.svelte`), bytes: bytes('<p>a</p>\n') }
	];

	it('같은 목록은 같은 id 이고, 순서가 달라도 같다', () => {
		const a = generationId('v1', list('card'));
		expect(a).toMatch(/^[0-9a-f]{16}$/);
		expect(generationId('v1', list('card').toReversed())).toBe(a);
	});

	it('폴더 이름만 다른 두 목록의 세대 id 가 다르다', () => {
		expect(generationId('v1', list('card'))).not.toBe(generationId('v1', list('card-2')));
	});

	it('허브 판, 뿌리의 역할, 바이트가 달라지면 id 가 다르다', () => {
		const base = generationId('v1', list('card'));
		expect(generationId('v2', list('card'))).not.toBe(base);
		const asHub = [
			{ path: tracked('hub-src', 'scenes/card/scene.ts'), bytes: bytes('export default 1;\n') },
			{ path: tracked('hub-src', 'scenes/card/Scene.svelte'), bytes: bytes('<p>a</p>\n') }
		];
		expect(generationId('v1', asHub)).not.toBe(base);
		const edited = list('card').map((f, i) => (i === 1 ? { ...f, bytes: bytes('<p>b</p>\n') } : f));
		expect(generationId('v1', edited)).not.toBe(base);
	});

	it('파일의 경계가 옮겨 가도 id 가 다르다', () => {
		// 길이를 함께 넣으므로 앞 파일의 끝을 뒤 파일로 옮긴 두 목록이 섞이지 않는다
		const a = [
			{ path: tracked('content', 'scenes/c/a.ts'), bytes: bytes('ab') },
			{ path: tracked('content', 'scenes/c/b.ts'), bytes: bytes('c') }
		];
		const b = [
			{ path: tracked('content', 'scenes/c/a.ts'), bytes: bytes('a') },
			{ path: tracked('content', 'scenes/c/b.ts'), bytes: bytes('bc') }
		];
		expect(generationId('v1', a)).not.toBe(generationId('v1', b));
	});
});

// 경로는 지어낸 것이다. 홈과 임시 폴더는 주어진 꼴과 실제 경로 두 꼴로 둔다(macOS 의 /var 는 /private/var 로 풀린다)
const HOME = '/Users/someone';
const TMP = '/var/folders/xy/T';
const REAL_TMP = '/private/var/folders/xy/T';
const HUB_ROOT = `${HOME}/work/presentation-hub`;
const CONTENT_ROOT = `${REAL_TMP}/ph-content-abc`;
const CACHE_DIR = `${HOME}/.cache/presentation-hub`;
const SCOPE = { roots: [HUB_ROOT, CONTENT_ROOT, CACHE_DIR], outside: [HOME, TMP, REAL_TMP, '/tmp', '/private/tmp'] };

describe('buildMessage', () => {
	const hub = HUB_ROOT;
	const content = CONTENT_ROOT;
	const roots = SCOPE;

	it('Svelte 의 "attempted to close an element" 오류는 꼬리표와 주소를 그대로 두고 경로만 내용 뿌리 기준으로 바꾼다', () => {
		const text = [
			`[plugin vite-plugin-svelte:compile] ${content}/scenes/broken/Scene.svelte:3:0 \`</div>\` attempted to close an element that was not open`,
			'https://svelte.dev/e/element_invalid_closing_tag',
			'1: <p>안녕</p>',
			'3: </div>',
			'   ^'
		].join('\n');
		expect(buildMessage(text, roots)).toBe(
			[
				'[plugin vite-plugin-svelte:compile] scenes/broken/Scene.svelte:3:0 `</div>` attempted to close an element that was not open',
				'https://svelte.dev/e/element_invalid_closing_tag',
				'1: <p>안녕</p>',
				'3: </div>',
				'   ^'
			].join('\n')
		);
	});

	it('코드 조각의 줄은 바이트 그대로 둔다. 소스에 적힌 주소 경로, 상대 경로, 정규식도 건드리지 않는다', () => {
		const line = " 3 │ const api = '/api/v1/items'; const re = /a\\/b/g; import '../x.css'; const p = '/a/b';";
		const frame = [
			'[PARSE_ERROR] Expected `;` but found `Identifier`',
			`   ╭─[ ${content}/scenes/a/scene.ts:3:9 ]`,
			line,
			'   │           ┬'
		].join('\n');
		const out = buildMessage(frame, roots);
		expect(out).toBe(
			['[PARSE_ERROR] Expected `;` but found `Identifier`', '   ╭─[ scenes/a/scene.ts:3:9 ]', line, '   │           ┬'].join(
				'\n'
			)
		);
	});

	it('주소와 그 쿼리, 닫는 태그, 홈과 임시 폴더 밖의 절대 경로는 바이트 그대로 둔다', () => {
		const text = [
			'https://example.org/?next=/docs/reference/scene',
			'https://svelte.dev/e/element_invalid_closing_tag',
			'`</div>` attempted to close an element that was not open',
			"const api = '/api/v1/items'",
			'/opt/elsewhere/lib/x.js:4:2',
			`${HOME}-other/x.js`
		].join('\n');
		expect(buildMessage(text, roots)).toBe(text);
	});

	it('홈이나 임시 폴더로 시작하는 경로 조각은 짧아도 통째로 자리표로 바꾼다. 주어진 꼴과 실제 경로 둘 다다', () => {
		const text = [
			`${HOME}/x`,
			`at ${HOME}`,
			`'${HOME}/Library/pnpm/store/v10/files/ab/cd' 를 읽지 못했다`,
			`(${TMP}/ph-other/a.js:4:2)`,
			`${REAL_TMP}/ph-other/b.js:7`,
			`file://${HOME}/y.js`,
			`\`${TMP}\``
		].join('\n');
		const out = buildMessage(text, roots);
		expect(out.split('\n')).toEqual([
			'(바깥 경로)',
			'at (바깥 경로)',
			"'(바깥 경로)' 를 읽지 못했다",
			'((바깥 경로):4:2)',
			'(바깥 경로):7',
			'(바깥 경로)',
			'`(바깥 경로)`'
		]);
		expect(buildMessage(out, roots)).toBe(out);
	});

	it('뿌리 아래의 경로는 뿌리 기준 상대 경로로 바꾸고, 겹친 뿌리는 긴 쪽부터 뗀다', () => {
		const inside = { roots: [hub, `${hub}/examples/content`, CACHE_DIR], outside: [HOME] };
		const text = [
			`${hub}/examples/content/scenes/a/Scene.svelte`,
			`${hub}/src/scenes/title/Scene.svelte`,
			`file://${hub}/src/scenes/title/scene.ts`,
			`${hub}/examples/content-other/scenes/b/c.ts`,
			`${CACHE_DIR}/generations/0123456789abcdef/manifest.json`,
			`${HOME}/Library/pnpm/store/v10/files/ab/cd:4:2`,
			`at ${hub}`
		].join('\n');
		const out = buildMessage(text, inside);
		expect(out.split('\n')).toEqual([
			'scenes/a/Scene.svelte',
			'src/scenes/title/Scene.svelte',
			'src/scenes/title/scene.ts',
			'examples/content-other/scenes/b/c.ts',
			'generations/0123456789abcdef/manifest.json',
			'(바깥 경로):4:2',
			'at .'
		]);
		expect(out).not.toContain(HOME);
		// 이미 바꾼 글을 다시 넣어도 같다. 빌더와 서버가 두 번 거친다
		expect(buildMessage(out, inside)).toBe(out);
	});

	it('Vite 의 /@fs 바로 뒤의 경로도 같은 규칙이다. 뿌리 아래는 /@fs 를 떼고 상대 경로로, 홈과 임시 폴더는 자리표로 바꾼다', () => {
		const text = [
			`/@fs${HOME}/x.js`,
			`/@fs${hub}/src/scenes/a.ts:3:1`,
			`http://localhost:5173/@fs${HOME}/y.js 를 불러오지 못했다`,
			`(/@fs${REAL_TMP}/ph-other/z.js:4:2)`,
			`/@fs/opt/elsewhere/w.js`
		].join('\n');
		const out = buildMessage(text, roots);
		expect(out.split('\n')).toEqual([
			'(바깥 경로)',
			'src/scenes/a.ts:3:1',
			'http://localhost:5173(바깥 경로) 를 불러오지 못했다',
			'((바깥 경로):4:2)',
			'/@fs/opt/elsewhere/w.js'
		]);
		expect(buildMessage(out, roots)).toBe(out);
		const win = { roots: ['C:\\work\\hub'], outside: ['C:\\Users\\someone'] };
		expect(buildMessage('/@fs/C:/Users/someone/x.js 와 /@fs/C:/work/hub/src/a.ts', win)).toBe('(바깥 경로) 와 src/a.ts');
	});

	it('http·https 주소는 그 안의 /@fs 경로만 바꾸고 나머지는 바이트 그대로 둔다. file:// 은 경로로 본다', () => {
		const kept = [
			'https://example.org/ko/문서/tmp/path',
			`https://example.org/ko/문서${HOME}/x`,
			`https://example.org/search?next=/tmp/x&from=${HOME}/y`,
			`http://127.0.0.1:5173/문서${REAL_TMP}/ph-other/a.js`
		];
		for (const text of kept) expect(buildMessage(text, roots), text).toBe(text);

		const text = [
			`http://localhost:5173/@fs${HOME}/y.js 를 불러오지 못했다`,
			`(https://svelte.dev/e/x) ${HOME}/a.js`,
			`https://example.org/ko/문서/tmp/path '${TMP}/b.js'`,
			`file://${HOME}/z.js`,
			`file:///tmp/ph-x/c.js:3:1`
		].join('\n');
		const out = buildMessage(text, roots);
		expect(out.split('\n')).toEqual([
			'http://localhost:5173(바깥 경로) 를 불러오지 못했다',
			'(https://svelte.dev/e/x) (바깥 경로)',
			"https://example.org/ko/문서/tmp/path '(바깥 경로)'",
			'(바깥 경로)',
			'(바깥 경로):3:1'
		]);
		expect(buildMessage(out, roots)).toBe(out);
	});

	it('시스템 임시 폴더 /tmp 와 그 실제 경로 아래도 자리표로 바꾸고, 이름 앞부분만 같은 폴더와 주소의 /tmp 는 둔다', () => {
		const text = [
			'/tmp/ph-x/a.js:3:1',
			"'/private/tmp/ph-x/b.js'",
			'/tmpfiles/c.js',
			'https://example.org/tmp/d.js'
		].join('\n');
		expect(buildMessage(text, roots).split('\n')).toEqual([
			'(바깥 경로):3:1',
			"'(바깥 경로)'",
			'/tmpfiles/c.js',
			'https://example.org/tmp/d.js'
		]);
	});

	it('뿌리와 이름 앞부분만 같은 이웃 폴더는 뿌리로 보지 않는다', () => {
		const out = buildMessage(`${content}-other/scenes/b/c.ts 와 ${content}/scenes/b/c.ts`, roots);
		expect(out).toBe('(바깥 경로) 와 scenes/b/c.ts');
	});

	it('윈도의 경로도 같은 규칙이다', () => {
		const win = { roots: ['C:\\work\\hub'], outside: ['C:\\Users\\someone'] };
		const out = buildMessage('C:\\work\\hub\\src\\scenes\\a.ts 와 C:\\Users\\someone\\AppData\\Local\\x.js:3:1', win);
		expect(out).toBe('src\\scenes\\a.ts 와 (바깥 경로):3:1');
	});
});

describe('rejectionsJson', () => {
	it('거절의 파일과 import 경로는 늘 뿌리 기준 상대 경로이거나 (바깥 경로)이고, 적힌 그대로의 지정자는 둔다', () => {
		const scene = SceneName.of('a');
		const errors = rejectionsJson(
			[
				new ForbiddenApi(scene, SourcePath.of(`${CONTENT_ROOT}/scenes/a/x.ts`), ApiName.of('Date.now')),
				new ForbiddenApi(scene, SourcePath.of('/opt/elsewhere/x.ts'), ApiName.of('Date.now')),
				new ForbiddenApi(scene, SourcePath.of('lib/y.ts'), ApiName.of('import.meta.url')),
				new ImportOutsideSceneRoot(scene, ImportSpec.of('/opt/elsewhere/secret.ts')),
				new ImportOutsideSceneRoot(scene, ImportSpec.of('../../decks/demo/deck.json')),
				new ImportOutsideSceneRoot(scene, ImportSpec.of('https://example.com/x.js')),
				new HubInternalImport(scene, ImportSpec.of(`${HUB_ROOT}/src/slices/stage/index.ts`)),
				new HubInternalImport(scene, ImportSpec.of(`/@fs${HUB_ROOT}/src/slices/stage/model.ts`))
			],
			SCOPE
		);
		const messages = errors.map((e) => e.message);
		expect(messages[0]).toContain('(scenes/a/x.ts)');
		expect(messages[1]).toContain('((바깥 경로))');
		expect(messages[2]).toContain('lib/y.ts에서 import.meta.url');
		expect(messages[3]).toMatch(/: \(바깥 경로\)$/);
		expect(messages[4]).toMatch(/: \.\.\/\.\.\/decks\/demo\/deck\.json$/);
		expect(messages[5]).toMatch(/: https:\/\/example\.com\/x\.js$/);
		expect(messages[6]).toMatch(/: src\/slices\/stage\/index\.ts$/);
		expect(messages[7]).toMatch(/: src\/slices\/stage\/model\.ts$/);
		expect(messages.join('\n')).not.toMatch(/\/opt\/|\/Users\/|\/var\/|\/@fs/);
		expect(errors.map((e) => [e.rule, e.scene])).toEqual([
			['forbidden-api', 'a'],
			['forbidden-api', 'a'],
			['forbidden-api', 'a'],
			['import-outside-scene-root', 'a'],
			['import-outside-scene-root', 'a'],
			['import-outside-scene-root', 'a'],
			['hub-internal-import', 'a'],
			['hub-internal-import', 'a']
		]);
	});
});

describe('scene-definition 거절', () => {
	it('장면 이름과 까닭을 싣고, 까닭에 든 기기의 경로는 지운다', () => {
		const errors = rejectionsJson(
			[
				new SceneDefinitionInvalid(SceneName.of('chart'), Detail.of('장면 정의가 올바르지 않다: version 은 1 이상의 정수다')),
				new SceneDefinitionInvalid(SceneName.of('board'), Detail.of(`Cannot find module '${CACHE_DIR}/generations/.tmp-x/meta/board.mjs'`))
			],
			SCOPE
		);
		expect(errors.map((e) => [e.rule, e.scene])).toEqual([
			['scene-definition', 'chart'],
			['scene-definition', 'board']
		]);
		expect(errors[0]?.message).toContain('version 은 1 이상의 정수다');
		expect(errors[1]?.message).toContain("'generations/.tmp-x/meta/board.mjs'");
		expect(errors.map((e) => e.message).join('\n')).not.toMatch(/\/Users\/|\/var\//);
	});
});

/** 꼴이 맞는 장면 메타 하나 */
const metaOf = (id: string): SceneMetaJson => ({
	id,
	version: 1,
	name: id,
	kind: 'slide',
	fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [],
	beats: null,
	beatDur: 800,
	continuable: false,
	variantOf: null
});

describe('readSceneMetaJson', () => {
	const full: SceneMetaJson = {
		id: 'board--wide',
		version: 3,
		name: '보드',
		kind: 'continuous',
		fields: {
			title: { kind: 'text', label: '제목', description: '맨 위에 보이는 글' },
			photo: { kind: 'media', label: '사진', description: null, pixels: false },
			panels: { kind: 'list', description: null, item: { kind: 'list', description: null, item: { kind: 'media', label: '패널', description: null, pixels: true } } },
			count: { kind: 'number', label: '개수', description: null, unit: '개', min: 1, max: 12, step: 1 },
			ratio: { kind: 'number', label: '비율', description: null, unit: null, min: null, max: null, step: null },
			tone: { kind: 'color', label: '강조색', description: null, options: ['--color-accent', '--color-danger'] },
			side: { kind: 'select', label: '자리', description: null, options: ['left', 'right'] },
			shown: { kind: 'boolean', label: '보이기', description: null }
		},
		anchors: ['intro', 'detail'],
		beats: [0.5, 1],
		beatDur: 600,
		continuable: true,
		variantOf: 'board'
	};

	it('칸의 일곱 종류와 채운 열쇠를 그대로 읽고 칸의 차례를 지킨다', () => {
		const read = readSceneMetaJson(JSON.parse(JSON.stringify(full)));
		expect(read).toEqual(full);
		expect(Object.keys(read?.fields ?? {})).toEqual(Object.keys(full.fields));
		expect(readSceneMetaJson(metaOf('title'))).toEqual(metaOf('title'));
		expect(readSceneMetaJson({ ...full, fields: {}, anchors: [], beats: [] })).toEqual({ ...full, fields: {}, anchors: [], beats: [] });
	});

	const without = (meta: Record<string, unknown>, key: string): Record<string, unknown> =>
		Object.fromEntries(Object.entries(meta).filter(([name]) => name !== key));

	it('칸 이름이 객체의 이름과 겹쳐도 제 칸으로 읽는다', () => {
		const text = JSON.stringify(full).replace('"title":', '"__proto__":').replace('"photo":', '"constructor":');
		const read = readSceneMetaJson(JSON.parse(text));
		expect(Object.keys(read?.fields ?? {})).toEqual(['__proto__', 'constructor', 'panels', 'count', 'ratio', 'tone', 'side', 'shown']);
	});

	it.each([
		['객체가 아니다', null],
		['객체가 아니다', 'meta'],
		['객체가 아니다', []],
		['열쇠가 빠졌다', without(full, 'variantOf')],
		['열쇠가 빠졌다', without(full, 'beats')],
		['모르는 열쇠가 있다', { ...full, migrate: 'v2' }],
		['id 가 비었다', { ...full, id: '' }],
		['version 이 정수가 아니다', { ...full, version: 1.5 }],
		['version 이 1 보다 작다', { ...full, version: 0 }],
		['version 이 안전한 정수가 아니다', { ...full, version: 2 ** 53 }],
		['name 이 비었다', { ...full, name: '' }],
		['kind 가 둘 가운데 하나가 아니다', { ...full, kind: 'video' }],
		['fields 가 표가 아니다', { ...full, fields: [] }],
		['anchors 가 겹친다', { ...full, anchors: ['intro', 'intro'] }],
		['anchors 에 문자열이 아닌 것이 있다', { ...full, anchors: [1] }],
		['beats 가 늘지 않는다', { ...full, beats: [1, 0.5] }],
		['beats 가 1 로 끝나지 않는다', { ...full, beats: [0.5] }],
		['beatDur 가 0 이다', { ...full, beatDur: 0 }],
		['beatDur 가 수가 아니다', { ...full, beatDur: '800' }],
		['beatDur 가 Number.MAX_SAFE_INTEGER 보다 크다', { ...full, beatDur: 1e308 }],
		['continuable 이 boolean 이 아니다', { ...full, continuable: 'no' }],
		['variantOf 가 문자열도 null 도 아니다', { ...full, variantOf: 3 }]
	])('메타의 꼴이 틀리면 null: %s', (_, raw) => {
		expect(readSceneMetaJson(raw)).toBeNull();
	});

	it.each([
		['모르는 칸', { kind: 'date', label: '날짜', description: null }],
		['label 이 없다', { kind: 'text', description: null }],
		['label 이 비었다', { kind: 'text', label: '', description: null }],
		['description 을 뺐다', { kind: 'text', label: '제목' }],
		['description 이 비었다', { kind: 'text', label: '제목', description: '' }],
		['description 이 글이 아니다', { kind: 'boolean', label: '보이기', description: 3 }],
		['모르는 열쇠', { kind: 'text', label: '제목', description: null, hint: '짧게' }],
		['number 가 아닌 칸에 unit 이 있다', { kind: 'text', label: '제목', description: null, unit: null }],
		['media 의 pixels 를 뺐다', { kind: 'media', label: '사진', description: null }],
		['list 의 item 이 칸이 아니다', { kind: 'list', description: null, item: 'text' }],
		['list 안쪽 칸의 꼴이 틀렸다', { kind: 'list', description: null, item: { kind: 'media', label: '패널', description: null } }],
		['list 에 label 을 달았다', { kind: 'list', label: '패널', description: null, item: { kind: 'text', label: '글', description: null } }],
		['number 의 범위를 뺐다', { kind: 'number', label: '수', description: null, unit: null }],
		['number 의 unit 을 뺐다', { kind: 'number', label: '수', description: null, min: null, max: null, step: null }],
		['number 의 unit 이 비었다', { kind: 'number', label: '수', description: null, unit: '', min: null, max: null, step: null }],
		['number 의 min 이 문자열이다', { kind: 'number', label: '수', description: null, unit: null, min: '1', max: null, step: null }],
		['number 의 min 이 max 보다 크다', { kind: 'number', label: '수', description: null, unit: null, min: 2, max: 1, step: null }],
		['number 의 step 이 0 이다', { kind: 'number', label: '수', description: null, unit: null, min: null, max: null, step: 0 }],
		['color 의 options 가 없다', { kind: 'color', label: '색', description: null }],
		['color 의 options 가 비었다', { kind: 'color', label: '색', description: null, options: [] }],
		['select 의 options 가 비었다', { kind: 'select', label: '자리', description: null, options: [] }],
		['select 의 options 가 겹친다', { kind: 'select', label: '자리', description: null, options: ['left', 'left'] }],
		['select 의 options 에 문자열이 아닌 것이 있다', { kind: 'select', label: '자리', description: null, options: ['left', 2] }]
	])('칸의 꼴이 틀리면 null: %s', (_, field) => {
		expect(readSceneMetaJson({ ...full, fields: { a: field } })).toBeNull();
		expect(readSceneMetaJson({ ...full, fields: { a: { kind: 'list', description: null, item: field } } })).toBeNull();
	});
});

describe('id 를 열쇠로 둔 표', () => {
	// id 꼴에 맞는 모든 글자를 열쇠로 받는다. 객체의 이름과 겹치는 열쇠도 그렇다
	const IDS = ['constructor', 'prototype', '__proto__', 'title'];
	// JSON 글로 쓴다. 객체 글자로 쓰면 __proto__ 가 열쇠가 아니라 프로토타입이 된다
	const manifestText = (ids: readonly string[]): string =>
		[
			'{"id":"0123456789abcdef","player":{"html":"player.html","js":"assets/player-a.js","css":[]},',
			`"scenes":{${ids.map((id) => `"${id}":{"js":"scenes/${id}-b.js","css":["scenes/${id}-c.css"],"preview":{"title":"${id}"},"meta":${JSON.stringify(metaOf(id))}}`).join(',')}},`,
			`"themes":{${ids.map((id) => `"${id}":{"css":"themes/${id}/theme-d.css","fonts":["themes/${id}/fonts/e.woff2"]}`).join(',')}}}`
		].join('');
	const own = (table: object, key: string): unknown => Object.getOwnPropertyDescriptor(table, key)?.value;

	const expectAllIds = (manifest: ManifestJson | null): void => {
		expect(manifest).not.toBeNull();
		if (manifest === null) return;
		expect(Object.keys(manifest.scenes)).toEqual(IDS);
		expect(Object.keys(manifest.themes)).toEqual(IDS);
		for (const id of IDS) {
			expect(Object.hasOwn(manifest.scenes, id), id).toBe(true);
			expect(own(manifest.scenes, id)).toEqual({
				js: `scenes/${id}-b.js`,
				css: [`scenes/${id}-c.css`],
				preview: { title: id },
				meta: metaOf(id)
			});
			expect(own(manifest.themes, id)).toEqual({ css: `themes/${id}/theme-d.css`, fonts: [`themes/${id}/fonts/e.woff2`] });
		}
		// 다시 만든 표는 프로토타입이 없어, 없는 id 를 찾아도 객체의 이름이 나오지 않는다
		expect(Object.getPrototypeOf(manifest.scenes)).toBeNull();
		expect(Object.getPrototypeOf(manifest.themes)).toBeNull();
	};

	it('캐시의 manifest.json 을 읽을 때 constructor·prototype·__proto__ 장면과 테마가 남는다', () => {
		expectAllIds(readManifestJson(JSON.parse(manifestText(IDS))));
	});

	it('빌더 프로세스의 답을 읽을 때도 남는다', () => {
		const reply = readBuildJson(
			JSON.parse(`{"ok":true,"dir":"/somewhere/generations/0123456789abcdef","manifest":${manifestText(IDS)},"themeErrors":[]}`)
		);
		expect(reply?.ok).toBe(true);
		expectAllIds(reply !== null && reply.ok ? reply.manifest : null);
	});

	it('장면 뿌리의 glob 사용자가 없는 세대와 기록하지 않은 세대를 캐시와 빌더 응답에서 구분한다', () => {
		const manifest = JSON.parse(manifestText(['title']));
		expect(readManifestJson(manifest)).not.toHaveProperty('sceneRootGlobs');
		const sceneRootGlobs = { 'hub-src': ['title'], content: [] };
		const saved = { ...manifest, sceneRootGlobs };
		expect(readManifestJson(saved)?.sceneRootGlobs).toEqual(sceneRootGlobs);
		expect(readBuildJson({ ok: true, dir: '/generation', themeErrors: [], manifest: saved }))
			.toMatchObject({ manifest: { sceneRootGlobs } });
		expect(readManifestJson({ ...manifest, sceneRootGlobs: { content: [] } })).toBeNull();
	});

	it('렌더링 서명을 실은 빌더 응답은 소문자 64자리 굽기 서명을 요구한다', () => {
		const manifest = JSON.parse(manifestText(['title']));
		const signatures = { player: 'a'.repeat(64), scenes: [], themes: [] };
		const reply = { ok: true, dir: '/somewhere/generations/0123456789abcdef', themeErrors: [] };
		const valid = { ...manifest, signatures: { ...signatures, bake: 'b'.repeat(64) } };
		expect(readBuildJson({ ...reply, manifest: valid })).toMatchObject({ manifest: { signatures: valid.signatures } });
		for (const bake of [undefined, 'b'.repeat(63), 'B'.repeat(64)]) {
			const malformed = { ...manifest, signatures: { ...signatures, bake } };
			expect(readManifestJson(malformed)).toBeNull();
			expect(readBuildJson({ ...reply, manifest: malformed })).toBeNull();
		}
	});

	it('장면 화면이 받는 세대에도 남는다', () => {
		const manifest = readManifestJson(JSON.parse(manifestText(IDS)));
		if (manifest === null) throw new Error('manifest 를 읽지 못했다');
		const screen = stageScreen({
			generation: { dir: '/somewhere/generations/0123456789abcdef', manifest, themeErrors: [] },
			lastBuild: null
		});
		expect(screen.generation?.scenes.map((s) => s.id)).toEqual(['__proto__', 'constructor', 'prototype', 'title']);
		expect(screen.generation?.scenes[0]).toEqual({
			id: '__proto__', name: '__proto__', variantOf: null, base: false, beats: null, beatDur: 800, previewError: null, comparison: null,
			js: '/g/0123456789abcdef/scenes/__proto__-b.js',
			css: ['/g/0123456789abcdef/scenes/__proto__-c.css'],
			preview: { title: '__proto__' }
		});
	});

	it('항목 하나라도 꼴이 틀리면 표 전체를 읽지 않는다', () => {
		const good = JSON.parse(manifestText(['title']));
		expect(readManifestJson(good)).not.toBeNull();
		expect(readManifestJson({ ...good, scenes: { title: { js: 1, css: [], preview: null, meta: metaOf('title') } } })).toBeNull();
		expect(readManifestJson({ ...good, themes: { plain: { css: null, fonts: [] } } })).toBeNull();
		expect(readManifestJson({ ...good, scenes: [] })).toBeNull();
		expect(readManifestJson({ ...good, themes: null })).toBeNull();
	});

	it('테마 항목은 css 와 fonts(세대 폴더 기준 경로 목록)를 읽고, fonts 가 없는 옛 꼴은 읽지 않는다', () => {
		const good = JSON.parse(manifestText(['title']));
		const theme = { css: 'themes/plain/theme-0a1b2c3d.css', fonts: ['themes/plain/fonts/a.woff2', 'themes/plain/b.woff2'] };
		expect(readManifestJson({ ...good, themes: { plain: theme } })?.themes['plain']).toEqual(theme);
		expect(readManifestJson({ ...good, themes: { plain: { ...theme, fonts: [] } } })?.themes['plain']).toEqual({ ...theme, fonts: [] });
		// 글꼴 파일을 싣기 전의 판이 만든 목록
		expect(readManifestJson({ ...good, themes: { plain: { css: 'themes/plain-0a1b2c3d.css' } } })).toBeNull();
		expect(readManifestJson({ ...good, themes: { plain: { ...theme, fonts: 'themes/plain/a.woff2' } } })).toBeNull();
		expect(readManifestJson({ ...good, themes: { plain: { ...theme, fonts: [1] } } })).toBeNull();
	});

	it('장면에 meta 가 없거나 그 꼴이 틀리면 세대 목록을 읽지 않는다', () => {
		const files = { js: 'scenes/title-b.js', css: [], preview: null };
		const good = JSON.parse(manifestText(['title']));
		expect(readManifestJson({ ...good, scenes: { title: { ...files, meta: metaOf('title') } } })).not.toBeNull();
		// 메타를 싣기 전의 판이 만든 목록
		expect(readManifestJson({ ...good, scenes: { title: files } })).toBeNull();
		expect(readManifestJson({ ...good, scenes: { title: { ...files, meta: null } } })).toBeNull();
		expect(readManifestJson({ ...good, scenes: { title: { ...files, meta: { ...metaOf('title'), beatDur: 0 } } } })).toBeNull();
		// 메타의 id 는 표의 열쇠와 같아야 한다
		expect(readManifestJson({ ...good, scenes: { title: { ...files, meta: metaOf('other') } } })).toBeNull();
		const reply = {
			ok: true,
			dir: '/somewhere/generations/0123456789abcdef',
			manifest: { ...good, scenes: { title: files } },
			themeErrors: []
		};
		expect(readBuildJson(reply)).toBeNull();
	});
});

describe('빌드 결과의 themeErrors', () => {
	const manifest = JSON.parse(
		[
			'{"id":"0123456789abcdef","player":{"html":"player.html","js":"assets/player-a.js","css":[]},',
			`"scenes":{"title":{"js":"scenes/title-b.js","css":[],"preview":null,"meta":${JSON.stringify(metaOf('title'))}}},`,
			'"themes":{"plain":{"css":"themes/plain/theme-0a1b2c3d.css","fonts":[]}}}'
		].join('')
	);
	const themeErrors = [
		{ theme: 'brand', rule: 'theme-contract', message: '계약 이름 1개를 테마 뿌리에서 조건 없이 선언하지 않았다: --color-accent' },
		{ theme: 'brand', rule: 'theme-font-file', message: '@font-face 의 src 가 부르는 글꼴 파일이 테마 폴더에 없다: fonts/a.woff2.' }
	];
	const dir = '/somewhere/generations/0123456789abcdef';

	it('빌더 프로세스의 답은 성공 쪽의 themeErrors 를 읽는다. 칸이 없거나 꼴이 틀린 답은 읽지 않는다', () => {
		const read = readBuildJson({ ok: true, dir, manifest, themeErrors });
		expect(read).toEqual({ ok: true, dir, manifest: readManifestJson(manifest), themeErrors });
		expect(readBuildJson({ ok: true, dir, manifest, themeErrors: [] })).toMatchObject({ ok: true, themeErrors: [] });
		// themeErrors 를 싣기 전의 판이 쓴 답
		expect(readBuildJson({ ok: true, dir, manifest })).toBeNull();
		expect(readBuildJson({ ok: true, dir, manifest, themeErrors: null })).toBeNull();
		expect(readBuildJson({ ok: true, dir, manifest, themeErrors: [{ theme: 'brand', rule: 'theme-contract' }] })).toBeNull();
		expect(readBuildJson({ ok: true, dir, manifest, themeErrors: [{ ...themeErrors[0], theme: 1 }] })).toBeNull();
		// 실패한 답에는 themeErrors 가 없다
		expect(readBuildJson({ ok: false, errors: [] })).toEqual({ ok: false, errors: [] });
	});

	it('세대 사본의 원본 상태는 빌더 답에서만 읽고 브라우저와 캐시 목록에는 싣지 않는다', () => {
		const sourcePins = [
			['content', 'scenes/_shared/nested.css', '1:2:3:4:5:6', 'a'.repeat(64)],
			['content', 'themes/ink', 'link:_base']
		];
		const fontNoticeFolders = [['content', 'themes/_fonts', 'ink']];
		const drawing = { player: 'b'.repeat(64), scenes: [['title', 'c'.repeat(64)]] };
		const input = { ok: true, dir, manifest, themeErrors, sourcePins, fontNoticeFolders, drawing };
		const reply = readBuildJson(input);
		if (!reply?.ok) throw new Error('빌더의 답을 읽지 못했다');
		expect(reply.sourcePins).toEqual(sourcePins);
		expect(reply.fontNoticeFolders).toEqual(fontNoticeFolders);
		expect(reply.drawing).toEqual(drawing);
		for (const wrong of [{ ...drawing, player: 'b' }, { ...drawing, scenes: [['title', null]] }, { player: drawing.player }]) {
			expect(readBuildJson({ ...input, drawing: wrong })).toBeNull();
		}
		// 세대 목록에 적혀 있어도 읽지 않는다
		const written = { ...manifest, signatures: { player: 'a'.repeat(64), bake: 'a'.repeat(64), scenes: [], themes: [], drawing } };
		expect(readManifestJson(written)?.signatures).not.toHaveProperty('drawing');
		expect(buildEventOf(reply)).not.toHaveProperty('drawing');
		expect(readBuildJson({ ...input, fontNoticeFolders: [['unknown', 'x', 'y']] })).toBeNull();
		expect(reply.manifest).not.toHaveProperty('fontNoticeFolders');
		expect(buildEventOf(reply)).not.toHaveProperty('fontNoticeFolders');
		expect(readBuildJson({ ...input, sourcePins: [['unknown', 'x', 'y']] })).toBeNull();
		expect(readBuildJson({ ...input, sourcePins: [['content', 'x']] })).toBeNull();
		expect(readBuildJson({ ...input, sourcePins: [['content', 'file', 'stamp', 'x']] })).toBeNull();
		expect(reply.manifest).not.toHaveProperty('sourcePins');
		expect(buildEventOf(reply)).not.toHaveProperty('sourcePins');
	});

	it('빌드 알림의 성공 쪽에 themeErrors 를 싣고, 장면 화면의 lastBuild 와 새로 붙은 화면의 알림에도 그대로 간다', () => {
		const reply = readBuildJson({ ok: true, dir, manifest, themeErrors });
		if (reply === null || !reply.ok) throw new Error('답을 읽지 못했다');
		const event = buildEventOf(reply);
		expect(event).toEqual({ ok: true, generation: '0123456789abcdef', themeErrors });
		const current = { generation: { dir: reply.dir, manifest: reply.manifest, themeErrors: reply.themeErrors }, lastBuild: event };
		expect(stageScreen(current).lastBuild).toEqual(event);
		expect(greeting(current)).toEqual([{ event: 'build', data: { ok: true, generation: '0123456789abcdef', themeErrors } }]);
		// 마지막 시도가 실패여도 지금 세대의 알림은 그 세대의 themeErrors 를 싣는다
		const failed = { ok: false as const, errors: [{ rule: 'compile-failed', scene: null, message: 'x' }] };
		expect(greeting({ ...current, lastBuild: failed })).toEqual([
			{ event: 'build', data: { ok: true, generation: '0123456789abcdef', themeErrors } },
			{ event: 'build', data: failed }
		]);
	});
});

describe('stageScreen', () => {
	const manifest: ManifestJson = {
		id: '0123456789abcdef',
		player: { html: 'player.html', js: 'assets/player-a.js', css: [] },
		scenes: {
			title: { js: 'scenes/title-b.js', css: ['scenes/title-c.css'], preview: { title: '제목' }, meta: metaOf('title') },
			'sample-card': { js: 'scenes/sample-card-d.js', css: [], preview: null, meta: metaOf('sample-card') }
		},
		themes: {}
	};

	it('편집기는 같은 세대의 필드와 파일을 보존하고 검사를 통과한 미리보기만 넣는다', () => {
		const current = { generation: { dir: '/somewhere', manifest, themeErrors: [] }, lastBuild: null, commit: null };
		const view = editorScreen(current, () => null).screen;
		expect(view?.generation.sceneMetas.scenes.map((scene) => scene.id)).toEqual(['sample-card', 'title']);
		expect(view?.generation.scenes.title).toEqual({
			js: '/g/0123456789abcdef/scenes/title-b.js',
			css: ['/g/0123456789abcdef/scenes/title-c.css']
		});
		expect(view?.previews).toEqual({ title: { title: '제목' } });
		expect(editorScreen(current, () => '입력 오류').screen?.previews).toEqual({});
		expect(editorScreen({ generation: null, lastBuild: null, commit: null }, () => null)).toEqual({ screen: null, unbuilt: null });
		const lastBuild = { ok: false as const, errors: [{ rule: 'install-failed', scene: null, message: '내려받지 못했다' }] };
		expect(editorScreen({ generation: null, lastBuild, commit: null }, () => null)).toEqual({ screen: null, unbuilt: lastBuild });
		expect(editorScreen({ ...current, lastBuild }, () => null).unbuilt).toBeNull();
		expect(JSON.stringify(view)).not.toContain('/somewhere');
	});

	it('커밋에 묶은 장면은 장면 화면과 넣을 장면에 없고, 편집기가 그릴 파일과 선언에는 있다', () => {
		const commit = '0a'.repeat(20);
		const pinned = `title@${commit}`;
		const failedPins = [{ name: `gone@${commit}`, message: '커밋을 찾지 못했습니다.' }];
		const current = {
			generation: {
				dir: '/somewhere', themeErrors: [],
				manifest: {
					...manifest, failedPins,
					scenes: { ...manifest.scenes, [pinned]: { js: 'scenes/title-p.js', css: [], preview: { title: '옛 제목' }, meta: metaOf(pinned) } }
				}
			},
			lastBuild: null, commit
		};
		expect(stageScreen(current).generation?.scenes.map(({ id }) => id)).toEqual(['sample-card', 'title']);
		expect(generationSummary(current).scenes).toEqual(['sample-card', 'title']);
		const view = editorScreen(current, () => null).screen;
		expect(view?.previews).toEqual({ title: { title: '제목' } });
		expect(view?.generation).toMatchObject({ commit, failedPins });
		expect(view?.generation.scenes[pinned]).toEqual({ js: '/g/0123456789abcdef/scenes/title-p.js', css: [] });
		expect(view?.generation.sceneMetas.scenes.map(({ id }) => id)).toEqual(['sample-card', 'title', pinned]);
		// 세대가 묶은 장면을 부르지 않았으면 빈 목록이다
		expect(editorScreen({ ...current, generation: { dir: '/somewhere', manifest, themeErrors: [] } }, () => null).screen?.generation.failedPins).toEqual([]);
	});

	it('발표 문서의 부트 값에는 그 덱의 구간이 쓰는 장면만 싣는다', () => {
		const pinned = (name: string) => `${name}@${'0a'.repeat(20)}`;
		const scene = (id: string) => ({ js: `scenes/${id}.js`, css: [], preview: null, meta: metaOf(id) });
		const scenes = Object.fromEntries(['title', 'sample-card', pinned('title'), pinned('secret')].map((id) => [id, scene(id)]));
		const opened = {
			ok: true as const, warnings: [],
			deck: { title: '덱', theme: 'default', segments: [{ id: 'a', scene: pinned('title') }, { id: 'b', scene: 'title' }, { id: 'c', scene: 'none' }] }
		};
		const boot = playerBoot('present', { dir: '/somewhere', manifest: { ...manifest, scenes }, themeErrors: [] }, opened, []);
		if (!('scenes' in boot)) throw new Error('덱을 연 부트 값이 아니다');
		expect(Object.keys(boot.scenes)).toEqual(['title', pinned('title')]);
		expect(boot.sceneMetas.scenes.map(({ id }) => id)).toEqual(['title', pinned('title')]);
		expect(JSON.stringify(boot)).not.toContain('secret');
	});

	it('장면을 id 순으로 싣고, 세대 폴더의 경로 없이 /g/<세대 id>/ 아래 주소만 준다', () => {
		const screen = stageScreen({
			generation: { dir: '/somewhere/generations/0123456789abcdef', manifest, themeErrors: [] },
			lastBuild: null
		});
		expect(screen.generation?.scenes.map((s) => s.id)).toEqual(['sample-card', 'title']);
		expect(screen.generation?.player).toBe('/g/0123456789abcdef/player.html');
		expect(screen.generation?.scenes[1]).toEqual({
			id: 'title', name: 'title', variantOf: null, base: false, beats: null, beatDur: 800, previewError: null, comparison: null,
			js: '/g/0123456789abcdef/scenes/title-b.js',
			css: ['/g/0123456789abcdef/scenes/title-c.css'],
			preview: { title: '제목' }
		});
		expect(JSON.stringify(screen)).not.toContain('/somewhere');
	});

	it('성공한 세대가 없으면 generation 이 null 이고 마지막 시도의 거절을 그대로 싣는다', () => {
		const lastBuild = {
			ok: false as const,
			errors: [{ rule: 'compile-failed', scene: 'a', message: 'scenes/a/Scene.svelte:1:1' }]
		};
		expect(stageScreen({ generation: null, lastBuild })).toEqual({ generation: null, lastBuild });
	});
});

describe('sceneMetasOf', () => {
	const manifest: ManifestJson = {
		id: '0123456789abcdef',
		player: { html: 'player.html', js: 'assets/player-a.js', css: [] },
		scenes: {
			title: { js: 'scenes/title-b.js', css: [], preview: null, meta: metaOf('title') },
			'sample-card': { js: 'scenes/sample-card-d.js', css: [], preview: null, meta: metaOf('sample-card') },
			board: { js: 'scenes/board-e.js', css: [], preview: null, meta: { ...metaOf('board'), kind: 'continuous', beats: [1] } }
		},
		themes: {}
	};

	it('세대의 장면 메타를 id 순으로 싣는다. 세대의 경로와 파일 이름은 싣지 않는다', () => {
		const list = sceneMetasOf({
			generation: { dir: '/somewhere/generations/0123456789abcdef', manifest, themeErrors: [] },
			lastBuild: null
		});
		expect(list).toEqual({
			scenes: [{ ...metaOf('board'), kind: 'continuous', beats: [1] }, metaOf('sample-card'), metaOf('title')]
		});
		expect(JSON.stringify(list)).not.toMatch(/somewhere|scenes\/|player/);
	});

	it('아직 세대가 없으면 빈 목록이다. 마지막 시도가 실패였어도 같다', () => {
		expect(sceneMetasOf({ generation: null, lastBuild: null })).toEqual({ scenes: [] });
		const lastBuild = { ok: false as const, errors: [{ rule: 'compile-failed', scene: null, message: 'x' }] };
		expect(sceneMetasOf({ generation: null, lastBuild })).toEqual({ scenes: [] });
	});

	it('객체의 이름과 겹치는 장면 id 도 싣는다', () => {
		const text = JSON.stringify({
			...manifest,
			scenes: { constructor: { js: 'a.js', css: [], preview: null, meta: metaOf('constructor') } }
		}).replace('"scenes":{', `"scenes":{"__proto__":${JSON.stringify({ js: 'b.js', css: [], preview: null, meta: metaOf('__proto__') })},`);
		const read = readManifestJson(JSON.parse(text));
		if (read === null) throw new Error('manifest 를 읽지 못했다');
		const list = sceneMetasOf({ generation: { dir: '/somewhere', manifest: read, themeErrors: [] }, lastBuild: null });
		expect(list.scenes.map((scene) => scene.id)).toEqual(['__proto__', 'constructor']);
	});
});

describe('generationSummary', () => {
	const manifest: ManifestJson = {
		id: '0123456789abcdef',
		player: { html: 'player.html', js: 'assets/player-a.js', css: [] },
		scenes: {
			title: { js: 'scenes/title-b.js', css: [], preview: null, meta: metaOf('title') },
			'sample-card': { js: 'scenes/sample-card-d.js', css: [], preview: null, meta: { ...metaOf('sample-card'), name: '카드' } }
		},
		themes: { plain: { css: 'themes/plain/theme-0a1b2c3d.css', fonts: [] } }
	};
	const dir = '/somewhere/generations/0123456789abcdef';
	const themeErrors = [
		{ theme: 'brand', rule: 'theme-contract', message: '계약 이름 1개를 테마 뿌리에서 조건 없이 선언하지 않았다: --color-accent' },
		{ theme: 'night', rule: 'theme-font-file', message: '@font-face 의 src 가 부르는 글꼴 파일이 테마 폴더에 없다: fonts/a.woff2.' }
	];
	const failed = { ok: false as const, errors: [{ rule: 'compile-failed', scene: null, message: 'x' }] };

	it('아직 세대가 없으면 세대 id 가 null 이고 테마 오류도 장면도 없다. 마지막 시도가 실패였어도 같다', () => {
		const empty = { id: null, themeErrors: [], themeStyles: {}, scenes: [], sceneNames: [] };
		expect(generationSummary({ generation: null, lastBuild: null })).toEqual(empty);
		expect(generationSummary({ generation: null, lastBuild: failed })).toEqual(empty);
	});

	const scenes = {
		scenes: ['sample-card', 'title'], sceneNames: ['카드', 'title'],
		themeStyles: { plain: '/g/0123456789abcdef/themes/plain/theme-0a1b2c3d.css' }
	};

	it('걸린 테마가 없는 세대는 테마 오류가 비고, 세대 id 와 장면의 id·이름, 테마 CSS 의 주소를 싣는다', () => {
		const summary = generationSummary({
			generation: { dir, manifest, themeErrors: [] },
			lastBuild: { ok: true, generation: manifest.id, themeErrors: [] }
		});
		expect(summary).toEqual({ id: manifest.id, themeErrors: [], ...scenes });
		expect(JSON.stringify(summary)).not.toMatch(/somewhere|scenes\/|player/);
	});

	it('걸린 테마가 여럿이면 그 세대가 낸 차례대로 모두 싣는다', () => {
		expect(
			generationSummary({ generation: { dir, manifest, themeErrors }, lastBuild: { ok: true, generation: manifest.id, themeErrors } })
		).toEqual({ id: manifest.id, themeErrors, ...scenes });
	});

	it('뒤의 빌드가 실패해도 지금 세대가 그대로이므로 그 세대의 id, 테마 오류, 장면을 싣는다', () => {
		expect(generationSummary({ generation: { dir, manifest, themeErrors }, lastBuild: failed })).toEqual({
			id: manifest.id,
			themeErrors,
			...scenes
		});
	});
});

describe('플레이어를 넣은 화면의 세대', () => {
	const manifest: ManifestJson = {
		id: '0123456789abcdef',
		player: { html: 'player.html', js: 'assets/_player-a.js', css: ['assets/_player-b.css', 'assets/_player-c.css'] },
		scenes: {
			title: { js: 'scenes/title-t.js', css: [], preview: null, meta: metaOf('title') },
			card: { js: 'scenes/card-c.js', css: ['assets/card-d.css'], preview: { title: '카드' }, meta: metaOf('card') }
		},
		themes: {
			plain: { css: 'themes/plain/theme-p.css', fonts: [] },
			default: { css: 'themes/default/theme-q.css', fonts: ['themes/default/fonts/a.woff2'] }
		}
	};
	const current = { generation: { dir: '/somewhere', manifest, themeErrors: [] }, lastBuild: null };
	const deck = { ok: true as const, deck: { v: 1, id: 'demo', title: '예제 덱', theme: 'default' }, warnings: [] };

	it('장면 화면은 플레이어 문서가 싣는 js·css 의 세대 안 이름을 차례대로 싣는다(주소가 아니다)', () => {
		expect(stageScreen(current).generation?.playerFiles).toEqual([
			'assets/_player-a.js',
			'assets/_player-b.css',
			'assets/_player-c.css'
		]);
	});

	it('장면 화면은 세대의 테마를 세대 주소로 바꿔 id 순으로 싣는다(장면에 걸 기본 테마를 고르는 데 쓴다)', () => {
		const themes = stageScreen(current).generation?.themes;
		expect(themes).toEqual({
			default: { css: '/g/0123456789abcdef/themes/default/theme-q.css', fonts: ['/g/0123456789abcdef/themes/default/fonts/a.woff2'] },
			plain: { css: '/g/0123456789abcdef/themes/plain/theme-p.css', fonts: [] }
		});
		expect(Object.keys(themes ?? {})).toEqual(['default', 'plain']);
	});

	it('시험용 페이지는 플레이어 문서와 파일 이름, 세대 주소로 바꾼 장면·테마(id 순), 장면 메타, 연 덱, 처음 그릴 정지 자리를 싣는다', () => {
		const page = embedPage(current, deck, 2);
		expect(page.generation).toEqual({
			id: '0123456789abcdef',
			player: '/g/0123456789abcdef/player.html',
			playerFiles: ['assets/_player-a.js', 'assets/_player-b.css', 'assets/_player-c.css'],
			scenes: {
				card: { js: '/g/0123456789abcdef/scenes/card-c.js', css: ['/g/0123456789abcdef/assets/card-d.css'] },
				title: { js: '/g/0123456789abcdef/scenes/title-t.js', css: [] }
			},
			themes: {
				default: { css: '/g/0123456789abcdef/themes/default/theme-q.css', fonts: ['/g/0123456789abcdef/themes/default/fonts/a.woff2'] },
				plain: { css: '/g/0123456789abcdef/themes/plain/theme-p.css', fonts: [] }
			},
			sceneMetas: sceneMetasOf(current)
		});
		expect(Object.keys(page.generation?.scenes ?? {})).toEqual(['card', 'title']);
		expect(Object.keys(page.generation?.themes ?? {})).toEqual(['default', 'plain']);
		expect(page.deck).toBe(deck);
		expect(page.at).toBe(2);
		expect(Object.keys(page)).toEqual(['generation', 'deck', 'at']);
	});

	it('성공한 세대가 아직 없으면 세대 없이 덱만 싣는다(마지막 빌드 결과는 싣지 않는다)', () => {
		const lastBuild = { ok: false as const, errors: [{ rule: 'compile-failed', scene: null, message: 'x' }] };
		expect(embedPage({ generation: null, lastBuild }, deckNotChosen(), 0)).toEqual({
			generation: null,
			deck: { ok: false, errors: [{ rule: 'deck-not-chosen', path: '', message: expect.stringContaining('?deck=') }] },
			at: 0
		});
	});

	it('주소의 ?at= 이 0 이상의 정수면 그 정지 자리이고, 없거나 그 밖의 글이면 0 이다', () => {
		expect(['0', '3', '12'].map(startStopOf)).toEqual([0, 3, 12]);
		expect([null, '', '-1', '1.5', '01', ' 2', '2 ', '1e2', '0x2', 'abc', '9007199254740992'].map(startStopOf)).toEqual(
			[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
		);
	});
});

describe('withBoot', () => {
	const PLAYER_HTML = [
		'<!doctype html>',
		'<html lang="ko">',
		'\t<head>',
		'\t\t<meta charset="utf-8" />',
		'\t\t<title>장면</title>',
		'\t\t<script type="module" src="./player.js"></script>',
		'\t</head>',
		'\t<body></body>',
		'</html>',
		''
	].join('\n');
	// 덱과 장면 메타를 실은 부트 값은 수 KB 다. 한글 2,000자면 UTF-8 로 6,000바이트다
	const LARGE_BOOT: PlayerBootJson = {
		mode: 'present',
		errors: [{ rule: 'deck-shape', path: 'title', message: '가'.repeat(2000) }]
	};

	it('글자 집합 선언이 문서의 첫 1024바이트 안에 남는다. base 는 head 의 맨 앞, 부트 값은 head 의 맨 끝이다', () => {
		const html = withBoot(PLAYER_HTML, '0123456789abcdef', LARGE_BOOT);
		const first = new TextDecoder().decode(bytes(html).slice(0, 1024));
		expect(first).toContain('<meta charset="utf-8" />');
		expect(html).toMatch(/<head>\s*<base href="\/g\/0123456789abcdef\/">\s*<meta charset/);
		expect(html).toMatch(/<script type="application\/json" id="ph-boot">[^<]*<\/script>\s*<\/head>/);
		expect(html.match(/<base /g)).toHaveLength(1);
		expect(html.match(/id="ph-boot"/g)).toHaveLength(1);
	});

	it('영어 덱을 실은 문서만 lang 을 en 으로 바꾸고, 한국어·혼합·정하지 않은 덱과 열지 못한 덱의 문서는 ko 다', () => {
		const lang = (language?: string) => /<html lang="(\w+)">/.exec(withBoot(PLAYER_HTML, '0123456789abcdef', {
			mode: 'capture', deck: { title: '<html lang="fr">', ...(language && { language }) }, sceneMetas: { scenes: [] }, generation: '0123456789abcdef',
			scenes: {}, themes: {}, derived: []
		}))?.[1];
		expect(['en', 'ko', 'mixed', undefined].map(lang)).toEqual(['en', 'ko', 'ko', 'ko']);
		expect(withBoot(PLAYER_HTML, '0123456789abcdef', LARGE_BOOT)).toContain('<html lang="ko">');
	});

	it('withTitle 은 탭 제목만 바꾸고, 제목의 <, >, & 를 글자로 적는다', () => {
		const html = withTitle(withBoot(PLAYER_HTML, '0123456789abcdef', LARGE_BOOT), '분기 실적 <요약> & 전망');
		expect(html).toContain('<title>분기 실적 &lt;요약&gt; &amp; 전망</title>');
		expect(html.match(/<title>/g)).toHaveLength(1);
		expect(html).toMatch(/<script type="application\/json" id="ph-boot">[^<]*<\/script>\s*<\/head>/);
		// 바꿀 글에 $ 가 있어도 그대로 적는다
		expect(withTitle(PLAYER_HTML, '$& $1 가격')).toContain('<title>$&amp; $1 가격</title>');
	});

	it('title 이 없는 문서에 withTitle 을 부르면 던진다', () => {
		expect(() => withTitle('<html><head></head><body></body></html>', '덱')).toThrow('title');
	});

	it('head 가 열리지 않았거나 닫히지 않은 문서는 던진다', () => {
		expect(() => withBoot('<html><body></body></html>', '0123456789abcdef', LARGE_BOOT)).toThrow('head');
		expect(() => withBoot('<html><head><title>장면</title><body></body></html>', '0123456789abcdef', LARGE_BOOT)).toThrow(
			'head'
		);
	});
});
