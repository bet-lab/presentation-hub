import { describe, expect, it } from 'vitest';
import { ContentPackage, ContentScenes, ContentThemes, HubScenes, HubThemes, TrackedPath } from './generation.values.ts';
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
