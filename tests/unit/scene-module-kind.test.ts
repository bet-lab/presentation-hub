import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extensionRefusal, loadedByOthers, moduleKind, nameRefusal, SVELTE_STYLE_ID_RE } from '../../vite/scenes/module-kind.ts';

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
		[`${dir}/helper.mjs`, 'script'],
		// 조각(#)도 질의처럼 떼고 본다(Vite 의 cleanUrl)
		[`${dir}/part.js#section`, 'script'],
		[`${dir}/s.css`, 'style'],
		[`${dir}/s.css?inline`, 'style'],
		[`${dir}/s.css?x.js`, 'style'],
		// vite-plugin-svelte 가 .svelte 의 <style> 을 내는 가상 모듈
		[`${dir}/Scene.svelte?svelte&type=style&lang.css`, 'style'],
		// 맨 svelte 질의나 .svelte 가 아닌 파일의 같은 꼴은 그 가상 모듈이 아니다
		[`${dir}/Scene.svelte?svelte`, 'script'],
		[`${dir}/helper.js?svelte&type=style&lang.css`, 'script'],
		// Vite 가 코드나 스타일로 읽지만 장면이 쓰지 않는 종류는 거절한다. 확장자가 없는 파일도 Vite 는 코드로 읽는다.
		[`${dir}/helper`, 'refused'],
		[`${dir}/helper?import`, 'refused'],
		[`${dir}/x.mdx`, 'refused'],
		[`${dir}/x.cjs`, 'refused'],
		[`${dir}/x.tsx`, 'refused'],
		[`${dir}/x.jsx`, 'refused'],
		[`${dir}/x.vue`, 'refused'],
		[`${dir}/s.scss`, 'refused'],
		[`${dir}/s.less`, 'refused'],
		// 스크립트도 스타일도 아닌 것(그림·JSON·글꼴 등)은 보지 않는다
		[`${dir}/bg.png`, null],
		[`${dir}/shader.glsl`, null],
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
		[`${dir}/helper`, false],
		[`${dir}/a.png?inline`, false]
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

describe('nameRefusal', () => {
	it.each([
		// 장면이 쓰는 꼴
		['./a.css', `${dir}/Scene.svelte`, null],
		['./a.css?url', `${dir}/Scene.svelte`, null],
		// vite-plugin-svelte 가 .svelte 의 컴파일 결과에 넣는 그 파일 자신의 스타일 모듈
		[`${dir}/Scene.svelte?svelte&type=style&lang.css`, `${dir}/Scene.svelte`, null],
		[`${dir}/Other.svelte?svelte&type=style&lang.css`, `${dir}/Scene.svelte`, '질의'],
		// Vite 가 .css?url 을 구울 때 그 파일 자신에게 넣는 import. 그 짝만 받는다.
		[`${dir}/a.css?transform-only`, `${dir}/a.css?url`, null],
		[`${dir}/a.css?transform-only`, `${dir}/b.css?url`, '질의'],
		[`${dir}/a.css?transform-only`, `${dir}/a.css`, '질의'],
		[`${dir}/a.css?transform-only`, `${dir}/a.css?inline`, '질의'],
		[`${dir}/a.css?transform-only`, `${dir}/a.css?url&inline`, '질의'],
		[`${dir}/a.css?transform-only`, `${dir}/Scene.svelte`, '질의'],
		[`${dir}/a.js?transform-only`, `${dir}/a.js?url`, '질의'],
		[`${dir}/a.css?transform-only&x`, `${dir}/a.css?url`, '질의'],
		['./a.css?transform-only', `${dir}/a.css?url`, '질의']
	])('%s from %s', (id, importer, why) => {
		const found = nameRefusal(id, importer);
		if (why === null) expect(found).toBeNull();
		else expect(found).toContain(why);
	});
});

describe('extensionRefusal', () => {
	it.each([
		[`${dir}/s.css`, null],
		[`${dir}/a.png`, null],
		[`${dir}/x.mdx`, '확장자 .mdx'],
		[`${dir}/helper`, '확장자 없음'],
		// Vite 의 cssModuleRE 와 같은 꼴(대소문자를 가린다)
		[`${dir}/x.module.css`, 'CSS Modules 파일'],
		[`${dir}/x.module.scss`, 'CSS Modules 파일'],
		[`${dir}/x.MODULE.css`, null],
		[`${dir}/module.css`, null]
	])('%s', (file, why) => {
		const found = extensionRefusal(file);
		if (why === null) expect(found).toBeNull();
		else expect(found).toContain(why);
	});
});
