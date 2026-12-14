import { describe, expect, it } from 'vitest';
import { scanCodeFile, workerQuery } from './scene-source.server.ts';

// 장면 코드에서 금지한 API 를 찾는 검사(scanCodeFile)의 목록 항목을 하나씩 본다. 항목마다 그 항목 하나만 찾아내야 하고,
// 항목이 목록에서 빠지면 그 칸의 시험이 빨개져야 한다. 설계의 금지 목록(시계·난수, 한 프레임 기다리기, svelte/motion,
// import.meta.url, 워커)이 어느 자리(.ts, Svelte 의 두 스크립트와 템플릿)에서 보여야 하는지를 표로 둔다.

/** 금지 항목 하나. api 는 거절 사유로 보이는 이름, expr 는 그것을 쓰는 식, 모듈 항목은 stmt 로 선언 꼴도 본다 */
type Forbidden = { api: string; expr: string; stmt?: string };

const FORBIDDEN: readonly Forbidden[] = [
	{ api: 'setTimeout', expr: 'setTimeout(() => {}, 0)' },
	{ api: 'setInterval', expr: 'setInterval(() => {}, 1000)' },
	{ api: 'requestAnimationFrame', expr: 'requestAnimationFrame(() => {})' },
	{ api: 'Date.now', expr: 'Date.now()' },
	{ api: 'performance.now', expr: 'performance.now()' },
	{ api: 'Math.random', expr: 'Math.random()' },
	{ api: 'svelte/motion', expr: "import('svelte/motion')", stmt: "import { spring } from 'svelte/motion';" },
	{ api: 'import.meta.url', expr: 'import.meta.url' },
	{ api: 'new Worker', expr: "new Worker('w.js')" },
	{ api: 'new SharedWorker', expr: "new SharedWorker('w.js')" },
	{ api: '?worker', expr: "import('./w.ts?worker')", stmt: "import W from './w.ts?worker';" },
	{ api: '?worker&url', expr: "import('./w.ts?worker&url')", stmt: "import u from './w.ts?worker&url';" },
	{ api: '?sharedworker', expr: "import('./w.ts?sharedworker')", stmt: "import S from './w.ts?sharedworker';" }
];

/** 항목을 쓰는 코드 파일의 한 자리. text 는 그 자리에 항목을 둔 파일 내용 */
type Place = { name: string; file: string; text: (item: Forbidden) => string };

const statement = (item: Forbidden): string => item.stmt ?? `export const v = ${item.expr};`;

const PLACES: readonly Place[] = [
	{ name: '.ts 파일', file: 'helper.ts', text: (item) => `${statement(item)}\n` },
	{ name: 'Svelte 인스턴스 스크립트', file: 'Scene.svelte', text: (item) => `<script lang="ts">\n${item.stmt ?? `const v = ${item.expr};`}\n</script>\n\n<p>x</p>\n` },
	{ name: 'Svelte 모듈 스크립트', file: 'Scene.svelte', text: (item) => `<script module lang="ts">\n${statement(item)}\n</script>\n\n<p>x</p>\n` },
	{ name: 'Svelte 템플릿', file: 'Scene.svelte', text: (item) => `<p>{${item.expr}}</p>\n` }
];

const CELLS = FORBIDDEN.flatMap((item) => PLACES.map((place) => [item.api, place.name, item, place] as const));

describe('scanCodeFile 의 금지 목록', () => {
	it.each(CELLS)('%s 를 %s 에서 쓰면 그 이름 하나로 거절된다', async (_api, _place, item, place) => {
		expect(await scanCodeFile(place.file, place.text(item))).toEqual({ apis: [item.api] });
	});

	it('금지 항목을 쓰지 않는 코드는 아무것도 찾지 않는다', async () => {
		const ts = 'export const v = { setTimeout: 1, now: Date.parse("2020-01-01"), r: Math.floor(1.5), m: performance.mark("a") };\n';
		const svelte = '<script lang="ts">\n\tconst v = Math.max(1, 2);\n</script>\n\n<p>{v} {Date.parse("2020-01-01")}</p>\n';
		expect(await scanCodeFile('helper.ts', ts)).toEqual({ apis: [] });
		expect(await scanCodeFile('Scene.svelte', svelte)).toEqual({ apis: [] });
	});

	it('같은 항목을 여러 번 써도 한 번만 적는다', async () => {
		expect(await scanCodeFile('helper.ts', 'setTimeout(a, 0);\nsetTimeout(b, 0);\n')).toEqual({ apis: ['setTimeout'] });
	});

	it.each([
		["import { x } from './w.ts?worker';\n", '?worker'],
		["export { x } from './w.ts?worker';\n", '?worker'],
		["export * from './w.ts?sharedworker';\n", '?sharedworker'],
		["const m = import('./w.ts?worker&url');\n", '?worker&url']
	])('모듈 이름의 워커 쿼리는 import·재수출·동적 import 어느 꼴이든 찾는다: %s', async (text, api) => {
		expect(await scanCodeFile('helper.ts', text)).toEqual({ apis: [api] });
	});

	it.each([
		["export const v = import.meta['url'];\n", 'helper.ts'],
		['const { url } = import.meta;\nexport const v = url;\n', 'helper.ts'],
		["<script lang=\"ts\">\n\tconst v = import.meta['url'];\n</script>\n\n<p>x</p>\n", 'Scene.svelte'],
		['<script lang="ts">\n\tconst { url } = import.meta;\n</script>\n\n<p>{url}</p>\n', 'Scene.svelte']
	])('import.meta.url 은 대괄호 접근과 구조 분해로 써도 찾는다: %s', async (text, file) => {
		expect(await scanCodeFile(file, text)).toEqual({ apis: ['import.meta.url'] });
	});

	it('읽을 수 없는 Svelte 파일은 금지 API 를 찾은 것이 아니라 읽지 못한 까닭을 돌려준다', async () => {
		const scanned = await scanCodeFile('Scene.svelte', '<p>{</p>');
		expect(scanned).toHaveProperty('unreadable');
	});
});

describe('workerQuery', () => {
	it.each([
		['./w.ts?worker', '?worker'],
		['./w.ts?worker&url', '?worker&url'],
		['./w.ts?sharedworker', '?sharedworker'],
		['./w.ts?inline&worker', '?worker'],
		['./w.ts?url', null],
		['./w.ts', null]
	])('%s → %s', (spec, expected) => {
		expect(workerQuery(spec)).toBe(expected);
	});
});
