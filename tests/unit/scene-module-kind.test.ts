import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadedByOthers, moduleKind, SVELTE_STYLE_ID_RE } from '../../vite/scenes/module-kind.ts';

const dir = '/content/scenes/card';

describe('moduleKind', () => {
	it.each([
		// 질의를 뗀 파일로 정한다
		[`${dir}/helper.js`, 'script'],
		[`${dir}/helper.js?x.css`, 'script'],
		[`${dir}/helper.js?worker-x.css`, 'script'],
		[`${dir}/Scene.svelte`, 'script'],
		[`${dir}/scene.ts`, 'script'],
		[`${dir}/w.js?worker_file&type=module`, 'script'],
		// Vite 처럼 확장자가 없는 파일은 JavaScript 다
		[`${dir}/helper`, 'script'],
		[`${dir}/helper?import`, 'script'],
		[`${dir}/s.css`, 'style'],
		[`${dir}/s.css?inline`, 'style'],
		[`${dir}/s.css?x.js`, 'style'],
		// vite-plugin-svelte 가 .svelte 의 <style> 을 내는 가상 모듈
		[`${dir}/Scene.svelte?svelte&type=style&lang.css`, 'style'],
		// 맨 svelte 질의나 .svelte 가 아닌 파일의 같은 꼴은 그 가상 모듈이 아니다
		[`${dir}/Scene.svelte?svelte`, 'script'],
		[`${dir}/helper.js?svelte&type=style&lang.css`, 'script'],
		// 스크립트도 스타일도 아닌 것은 보지 않는다
		[`${dir}/bg.png`, null],
		[`${dir}/deck.json`, null],
		[`${dir}/font.woff2`, null]
	])('%s is %s', (id, kind) => {
		expect(moduleKind(id)).toBe(kind);
	});
});

describe('loadedByOthers', () => {
	it.each([
		// Vite 의 worker·asset 로더가 코드를 내는 정확한 꼴
		[`${dir}/w.js?worker`, true],
		[`${dir}/w.js?sharedworker&inline`, true],
		[`${dir}/a.txt?raw`, true],
		[`${dir}/a.png?url`, true],
		[`${dir}/Scene.svelte?svelte&type=style&lang.css`, true],
		// 그 밖은 Vite 가 파일을 읽는다(원본 맵 주석을 따라간다)
		[`${dir}/m.js?svelte`, false],
		[`${dir}/Scene.svelte?svelte`, false],
		[`${dir}/helper.js?svelte&type=style&lang.css`, false],
		[`${dir}/w.js?worker_file&type=module`, false],
		[`${dir}/m.js?raw-x`, false],
		[`${dir}/helper`, false]
	])('%s is %s', (id, others) => {
		expect(loadedByOthers(id)).toBe(others);
	});

	// 이 꼴은 vite-plugin-svelte 의 SVELTE_VIRTUAL_STYLE_ID_REGEX 와 같아야 한다. 그 플러그인을 올리면 여기서 알린다.
	it('uses the same virtual style filter as vite-plugin-svelte', () => {
		const entry = createRequire(import.meta.url).resolve('@sveltejs/vite-plugin-svelte');
		const constants = readFileSync(join(dirname(entry), 'utils/constants.js'), 'utf8');
		const m = /SVELTE_VIRTUAL_STYLE_ID_REGEX = (\/.+\/[a-z]*);/.exec(constants);
		expect(m?.[1]).toBe(String(SVELTE_STYLE_ID_RE));
	});
});
