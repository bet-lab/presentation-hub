import { describe, expect, it } from 'vitest';
import { chosenScene, loadMessage, readBuildEvent, renderedGeneration, toScanResult, type RawFolder } from './catalog.wire.ts';

const folder = (name: string, base: string, files: string[]): RawFolder => ({ name, dir: `${base}/${name}`, files });

describe('toScanResult', () => {
	it('목록을 JSON 꼴로 바꾼다', () => {
		const result = toScanResult({
			hub: [folder('title', '/h', ['scene.ts', 'Scene.svelte', 'preview.json'])],
			content: [folder('raw', '/c', ['scene.ts', 'mount.ts'])]
		});
		expect(result).toEqual({
			ok: true,
			list: {
				scenes: [
					{ id: 'raw', root: 'content', dir: '/c/raw', entry: 'module', preview: null },
					{ id: 'title', root: 'hub', dir: '/h/title', entry: 'svelte', preview: '/h/title/preview.json' }
				]
			}
		});
	});

	it('거절은 모두 글로 풀어 돌려준다', () => {
		const result = toScanResult({
			hub: [
				folder('title', '/h', ['scene.ts', 'Scene.svelte']),
				folder('both', '/h', ['scene.ts', 'Scene.svelte', 'mount.ts'])
			],
			content: [folder('title', '/c', ['scene.ts', 'Scene.svelte'])]
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toHaveLength(2);
		expect(result.errors.some((e) => e.includes('title') && e.includes('/h/title') && e.includes('/c/title'))).toBe(true);
		expect(result.errors.some((e) => e.includes('both') && e.includes('mount.ts'))).toBe(true);
	});

	it('읽을 수 없는 항목이 있으면 실패로 돌려준다', () => {
		const result = toScanResult({ hub: [{ name: '', dir: '/h/x', files: [] }], content: [] });
		expect(result.ok).toBe(false);
	});
});

describe('loadMessage', () => {
	const GEN = '/g/0123456789abcdef';
	const scene = { id: 'title', js: `${GEN}/scenes/title-a.js`, css: [`${GEN}/assets/title-b.css`], preview: { title: '제목' } };
	const defaultTheme = { css: `${GEN}/themes/default/theme-c.css`, fonts: [`${GEN}/themes/default/fonts/d.woff2`] };

	it('세대의 테마에 기본 테마(default)가 있으면 그 테마를 실어 보낸다. 다른 테마는 싣지 않는다', () => {
		const message = loadMessage(3, scene, { brand: { css: `${GEN}/themes/brand/theme-e.css`, fonts: [] }, default: defaultTheme });
		expect(Reflect.get(message, 'theme')).toEqual({ id: 'default', ...defaultTheme });
		expect(message).toMatchObject({ type: 'load', seq: 3, scene: { id: 'title', js: scene.js, css: scene.css } });
	});

	it('세대의 테마에 기본 테마가 없으면 theme 칸 없이 보낸다', () => {
		const message = loadMessage(3, scene, { brand: { css: `${GEN}/themes/brand/theme-e.css`, fonts: [] } });
		expect('theme' in message).toBe(false);
		expect('theme' in loadMessage(3, scene, {})).toBe(false);
	});
});

describe('readBuildEvent', () => {
	it('성공 알림에 실린 themeErrors 는 장면 화면이 쓰지 않으니 버리고 세대 id 만 읽는다', () => {
		const event = { ok: true, generation: '0123456789abcdef', themeErrors: [{ theme: 'a', rule: 'theme-contract', message: 'x' }] };
		expect(readBuildEvent(JSON.stringify(event))).toEqual({ ok: true, generation: '0123456789abcdef' });
		expect(readBuildEvent(JSON.stringify({ ...event, themeErrors: [] }))).toEqual({ ok: true, generation: '0123456789abcdef' });
	});
});

describe('renderedGeneration', () => {
	it('장면 목록의 세대와 틀이 아는 세대가 같으면 그 세대다', () => {
		expect(renderedGeneration('0123456789abcdef', '0123456789abcdef')).toBe('0123456789abcdef');
		expect(renderedGeneration(null, null)).toBeNull();
	});

	it('둘이 다르면 어느 세대도 아니다', () => {
		expect(renderedGeneration('fedcba9876543210', '0123456789abcdef')).toBeNull();
		expect(renderedGeneration('0123456789abcdef', null)).toBeNull();
		expect(renderedGeneration(null, '0123456789abcdef')).toBeNull();
	});
});

describe('chosenScene', () => {
	const scene = (id: string) => ({ id, js: `/g/0123456789abcdef/scenes/${id}.js`, css: [], preview: null });
	const scenes = [scene('pan-board'), scene('sample-card'), scene('title')];

	it('주소의 scene 이 목록에 있으면 그 장면이다', () => {
		expect(chosenScene(scenes, 'sample-card')).toBe(scenes[1]);
		expect(chosenScene(scenes, 'title')).toBe(scenes[2]);
	});

	it('주소에 scene 이 없으면 첫 장면이다', () => {
		expect(chosenScene(scenes, null)).toBe(scenes[0]);
	});

	it('주소의 scene 이 목록에 없는 id 면 첫 장면이다', () => {
		expect(chosenScene(scenes, 'gone')).toBe(scenes[0]);
		expect(chosenScene(scenes, '')).toBe(scenes[0]);
		expect(chosenScene(scenes, 'Pan-Board')).toBe(scenes[0]);
	});

	it('장면이 없으면 고른 장면도 없다', () => {
		expect(chosenScene([], null)).toBeNull();
		expect(chosenScene([], 'title')).toBeNull();
	});
});
