import { describe, expect, it } from 'vitest';
import { readBuildEvent, toScanResult, type RawFolder } from './catalog.wire.ts';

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

describe('readBuildEvent', () => {
	it('성공 알림에 실린 themeErrors 는 장면 화면이 쓰지 않으니 버리고 세대 id 만 읽는다', () => {
		const event = { ok: true, generation: '0123456789abcdef', themeErrors: [{ theme: 'a', rule: 'theme-contract', message: 'x' }] };
		expect(readBuildEvent(JSON.stringify(event))).toEqual({ ok: true, generation: '0123456789abcdef' });
		expect(readBuildEvent(JSON.stringify({ ...event, themeErrors: [] }))).toEqual({ ok: true, generation: '0123456789abcdef' });
	});
});
