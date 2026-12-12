import { describe, expect, it } from 'vitest';
import {
	ContentPackage,
	ContentScenes,
	ContentThemes,
	HubScenes,
	HubThemes,
	TrackedPath,
	type ManifestJson
} from './generation.values.ts';
import { buildMessage, stageScreen } from './generation.wire.ts';
import { generationId } from './scene-source.server.ts';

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

describe('buildMessage', () => {
	const hub = '/Users/someone/work/presentation-hub';
	const content = '/private/var/folders/xy/T/ph-content-abc';
	const roots = { hubRoot: hub, contentRoot: content };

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

	it('TypeScript 의 코드 조각은 줄을 그대로 두고, 소스에 적힌 상대 경로와 정규식도 건드리지 않는다', () => {
		const line = " 3 │ const re = /a\\/b/g; const x = 1 2; import '../x.css'; const p = '/a/b';";
		const frame = [
			'[PARSE_ERROR] Expected `;` but found `Identifier`',
			`   ╭─[ ${content}/scenes/a/scene.ts:3:9 ]`,
			line,
			'   │           ┬'
		].join('\n');
		const out = buildMessage(frame, roots);
		expect(out).toContain('   ╭─[ scenes/a/scene.ts:3:9 ]');
		expect(out).toContain(line);
		expect(out).not.toContain(content);
	});

	it('두 뿌리 밖의 절대 경로는 짧은 자리표로 바꾸고, 겹친 뿌리는 긴 쪽부터 뗀다', () => {
		const inside = { hubRoot: hub, contentRoot: `${hub}/examples/content` };
		const text = [
			`${hub}/examples/content/scenes/a/Scene.svelte`,
			`${hub}/src/scenes/title/Scene.svelte`,
			`file://${hub}/src/scenes/title/scene.ts`,
			`${hub}/examples/content-other/scenes/b/c.ts`,
			'/Users/someone/Library/pnpm/store/v10/files/ab/cd:4:2',
			'C:\\Users\\someone\\AppData\\Local\\x.js',
			`at ${hub}`
		].join('\n');
		const out = buildMessage(text, inside);
		expect(out.split('\n')).toEqual([
			'scenes/a/Scene.svelte',
			'src/scenes/title/Scene.svelte',
			'src/scenes/title/scene.ts',
			'examples/content-other/scenes/b/c.ts',
			'(바깥 경로):4:2',
			'(바깥 경로)',
			'at .'
		]);
		expect(out).not.toContain('/Users/someone');
		// 이미 바꾼 글을 다시 넣어도 같다. 빌더와 서버가 두 번 거친다
		expect(buildMessage(out, inside)).toBe(out);
	});

	it('뿌리와 이름 앞부분만 같은 이웃 폴더는 뿌리로 보지 않는다', () => {
		const out = buildMessage(`${content}-other/scenes/b/c.ts 와 ${content}/scenes/b/c.ts`, roots);
		expect(out).toBe('(바깥 경로) 와 scenes/b/c.ts');
	});
});

describe('stageScreen', () => {
	const manifest: ManifestJson = {
		id: '0123456789abcdef',
		player: { html: 'player.html', js: 'assets/player-a.js', css: [] },
		scenes: {
			title: { js: 'scenes/title-b.js', css: ['scenes/title-c.css'], preview: { title: '제목' } },
			'sample-card': { js: 'scenes/sample-card-d.js', css: [], preview: null }
		},
		themes: {}
	};

	it('장면을 id 순으로 싣고, 세대 폴더의 경로 없이 /g/<세대 id>/ 아래 주소만 준다', () => {
		const screen = stageScreen({ generation: { dir: '/somewhere/generations/0123456789abcdef', manifest }, lastBuild: null });
		expect(screen.generation?.scenes.map((s) => s.id)).toEqual(['sample-card', 'title']);
		expect(screen.generation?.player).toBe('/g/0123456789abcdef/player.html');
		expect(screen.generation?.scenes[1]).toEqual({
			id: 'title',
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
