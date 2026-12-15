import { describe, expect, it } from 'vitest';
import {
	Accepted,
	HubInternalImport,
	HubPlaces,
	ImportOutsideSceneRoot,
	PackageImporter,
	ResolveAsPath,
	ResolveFrom,
	SceneImporter
} from './build.model.ts';
import { FsPath, ImportSpec, PackageName, SceneName } from './generation.values.ts';
import {
	forbiddenModule,
	judgeDependencyTarget,
	judgePackageTarget,
	judgeTarget,
	judgeUntracedFile,
	routeDependencyImport,
	routeImport
} from './import-rule.decide.ts';
import { scanCodeFile } from './scene-source.server.ts';

const path = (raw: string): FsPath => {
	const parsed = FsPath.parse(raw);
	if (!(parsed instanceof FsPath)) throw new Error(`시험의 경로가 절대 경로가 아니다: ${raw}`);
	return parsed;
};

const hub = new HubPlaces(path('/hub'), path('/hub/src'), path('/hub/node_modules'), path('/hub/src/scene-kit'));
const names = (...raw: string[]): PackageName[] => raw.map((name) => PackageName.of(name));
const content = new SceneImporter(
	SceneName.of('lerp-card'),
	path('/content/scenes'),
	path('/content'),
	path('/content/node_modules'),
	names('d3-interpolate', '@types/d3-interpolate')
);
const hubScene = new SceneImporter(
	SceneName.of('title'),
	path('/hub/src/scenes'),
	path('/hub'),
	path('/hub/node_modules'),
	names('valibot')
);
const contentPackage = new PackageImporter(SceneName.of('lerp-card'), path('/content/node_modules'));

const route = (spec: string, importer = content) => routeImport(ImportSpec.of(spec), importer, hub);
const judge = (target: string, spec: string, importer = content) =>
	judgeTarget(path(target), ImportSpec.of(spec), importer, hub);
const judgePackage = (target: string, spec: string, importer = content) =>
	judgePackageTarget(path(target), ImportSpec.of(spec), importer, hub);

describe('routeImport, judgeTarget', () => {
	it('svelte 와 @presentation-hub/scene-kit 은 허브의 것으로 푼다', () => {
		for (const spec of ['svelte', 'svelte/internal/client', 'svelte/motion', '@presentation-hub/scene-kit']) {
			const decided = route(spec);
			expect(decided, spec).toBeInstanceOf(ResolveFrom);
			if (decided instanceof ResolveFrom) expect(decided.dir.text).toBe('/hub');
		}
	});

	it('그 밖의 맨 이름은 그 장면이 속한 뿌리의 의존성에서 푼다', () => {
		const fromContent = route('d3-interpolate');
		expect(fromContent).toBeInstanceOf(ResolveFrom);
		if (fromContent instanceof ResolveFrom) expect(fromContent.dir.text).toBe('/content');

		const fromHub = route('valibot', hubScene);
		expect(fromHub).toBeInstanceOf(ResolveFrom);
		if (fromHub instanceof ResolveFrom) expect(fromHub.dir.text).toBe('/hub');

		const scoped = route('@types/d3-interpolate/index.d.ts');
		expect(scoped).toBeInstanceOf(ResolveFrom);
		if (scoped instanceof ResolveFrom) expect(scoped.dir.text).toBe('/content');
	});

	it('실제 경로가 장면 뿌리 밖인 상대 경로는 ImportOutsideSceneRoot 다', () => {
		expect(route('./helper.ts')).toBeInstanceOf(ResolveAsPath);
		expect(route('../_shared/ease.ts')).toBeInstanceOf(ResolveAsPath);
		expect(judge('/content/scenes/lerp-card/helper.ts', './helper.ts')).toBeInstanceOf(Accepted);
		// 같은 뿌리의 다른 폴더(장면끼리 함께 쓰는 코드)는 받는다
		expect(judge('/content/scenes/_shared/ease.ts', '../_shared/ease.ts')).toBeInstanceOf(Accepted);

		expect(judge('/content/decks/demo/deck.json', '../../decks/demo/deck.json')).toBeInstanceOf(ImportOutsideSceneRoot);
		// 이름만 비슷한 옆 폴더는 뿌리 밖이다
		expect(judge('/content/scenes-old/x.ts', '../../scenes-old/x.ts')).toBeInstanceOf(ImportOutsideSceneRoot);
		// 링크가 가리키는 실제 경로로 본다. 적힌 이름은 장면 안이어도 실제 경로가 밖이면 거절이다
		expect(judge('/elsewhere/secret.ts', './link.ts')).toBeInstanceOf(ImportOutsideSceneRoot);
		// 패키지 이름 뒤의 .. 와 바깥 주소도 뿌리 밖이다
		expect(route('d3-interpolate/../../decks/demo/deck.json')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(route('https://example.com/x.js')).toBeInstanceOf(ImportOutsideSceneRoot);
	});

	it('허브 내부 모듈($app, #lib, src/slices 의 경로)은 HubInternalImport 다', () => {
		expect(route('$app/state')).toBeInstanceOf(HubInternalImport);
		expect(route('$lib/x')).toBeInstanceOf(HubInternalImport);
		expect(route('#lib/scene-kit/index.ts')).toBeInstanceOf(HubInternalImport);
		// 상대·절대 경로가 허브 src 안으로 풀리면 허브 내부다
		expect(judge('/hub/src/slices/stage/index.ts', '../../slices/stage/index.ts', hubScene)).toBeInstanceOf(
			HubInternalImport
		);
		expect(judge('/hub/src/slices/stage/index.ts', '/hub/src/slices/stage/index.ts')).toBeInstanceOf(HubInternalImport);
		// 허브 장면이 제 뿌리 안을 부르는 것은 받는다
		expect(judge('/hub/src/scenes/title/part.ts', './part.ts', hubScene)).toBeInstanceOf(Accepted);
	});

	it('장면 뿌리 안이어도 . 으로 시작하는 폴더와 node_modules 아래 파일은 ImportOutsideSceneRoot 다', () => {
		// 세대 id 와 금지 API 검사가 보지 않는 자리다
		expect(judge('/content/scenes/lerp-card/.lib/t.ts', './.lib/t.ts')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(judge('/content/scenes/.shared/t.ts', '../.shared/t.ts')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(judge('/content/scenes/lerp-card/node_modules/t.js', './node_modules/t.js')).toBeInstanceOf(
			ImportOutsideSceneRoot
		);
		expect(judge('/content/scenes/lerp-card/.x', './.x')).toBeInstanceOf(ImportOutsideSceneRoot);
		// 뿌리 위쪽의 마디는 보지 않는다
		const dotted = new SceneImporter(
			SceneName.of('a'),
			path('/x/.cache/scenes'),
			path('/x/.cache'),
			path('/x/.cache/node_modules'),
			names()
		);
		expect(judge('/x/.cache/scenes/a/b.ts', './b.ts', dotted)).toBeInstanceOf(Accepted);
	});

	it('맨 이름이 풀린 실제 경로: 내용 패키지는 그 뿌리의 node_modules 안, 허브 패키지는 허브의 node_modules 나 src/scene-kit 안이어야 한다', () => {
		expect(judgePackage('/content/node_modules/.pnpm/d3@1/node_modules/d3/index.js', 'd3')).toBeInstanceOf(Accepted);
		// 부모 폴더의 node_modules 로 올라간 해석은 뿌리 밖이다
		expect(judgePackage('/node_modules/leaky/index.js', 'leaky')).toBeInstanceOf(ImportOutsideSceneRoot);
		// 내용 장면이 허브의 의존성을 적지 않고 쓰는 것도 뿌리 밖이다
		expect(judgePackage('/hub/node_modules/valibot/index.js', 'valibot')).toBeInstanceOf(ImportOutsideSceneRoot);
		// link: 로 허브 src 안을 가리키면 허브 내부다
		expect(judgePackage('/hub/src/slices/stage-build/index.server.ts', 'hub-inside/index.server.ts')).toBeInstanceOf(
			HubInternalImport
		);
		// 허브 패키지
		expect(judgePackage('/hub/node_modules/.pnpm/svelte@5/node_modules/svelte/src/index.js', 'svelte')).toBeInstanceOf(
			Accepted
		);
		expect(judgePackage('/hub/src/scene-kit/index.ts', '@presentation-hub/scene-kit')).toBeInstanceOf(Accepted);
		expect(judgePackage('/content/node_modules/svelte/src/index.js', 'svelte')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(judgePackage('/hub/src/slices/x.ts', '@presentation-hub/scene-kit')).toBeInstanceOf(HubInternalImport);
		// 허브 장면의 다른 패키지는 허브의 node_modules 안이다
		expect(judgePackage('/hub/node_modules/valibot/index.js', 'valibot', hubScene)).toBeInstanceOf(Accepted);
	});

	it('장면이 그 뿌리의 package.json 에 적지 않은 패키지를 맨 이름으로 부르면 ImportOutsideSceneRoot 다', () => {
		// 설치 폴더에 있어도 적지 않은 패키지는 그 뿌리의 의존성이 아니다(설계 7.2절 규칙 2)
		expect(route('d3-color')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(route('sneaky/index.js')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(route('d3-interpolate/src/rgb.js')).toBeInstanceOf(ResolveFrom);
		// 허브 장면은 허브의 package.json 으로 본다
		expect(route('d3-interpolate', hubScene)).toBeInstanceOf(ImportOutsideSceneRoot);
		// 허브 패키지는 적지 않는다(적으면 거절이다)
		expect(route('svelte')).toBeInstanceOf(ResolveFrom);
	});

	it('내용 패키지 안의 import: 허브 패키지는 허브에서 풀고, 풀린 실제 경로는 그 설치 안이어야 한다', () => {
		const routed = routeDependencyImport(ImportSpec.of('svelte/internal/client'), hub);
		expect(routed).toBeInstanceOf(ResolveFrom);
		if (routed instanceof ResolveFrom) expect(routed.dir.text).toBe('/hub');
		expect(routeDependencyImport(ImportSpec.of('d3-color'), hub)).toBeInstanceOf(ResolveAsPath);
		expect(routeDependencyImport(ImportSpec.of('./src/index.js'), hub)).toBeInstanceOf(ResolveAsPath);

		const dep = (target: string, spec: string) =>
			judgeDependencyTarget(path(target), ImportSpec.of(spec), contentPackage, hub);
		expect(dep('/content/node_modules/.pnpm/d3-color@3/node_modules/d3-color/index.js', 'd3-color')).toBeInstanceOf(Accepted);
		expect(dep('/hub/node_modules/.pnpm/svelte@5/node_modules/svelte/src/index.js', 'svelte')).toBeInstanceOf(Accepted);
		expect(dep('/hub/src/scene-kit/index.ts', '@presentation-hub/scene-kit')).toBeInstanceOf(Accepted);
		// 허브 src 안의 다른 파일, 허브 설치의 다른 패키지, 그 밖은 받지 않는다
		expect(dep('/hub/src/slices/stage-build/generation.values.ts', '/hub/src/slices/stage-build/generation.values.ts')).toBeInstanceOf(
			HubInternalImport
		);
		expect(dep('/hub/node_modules/valibot/index.js', 'valibot')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(dep('/content/scenes/lerp-card/Scene.svelte', '../../scenes/lerp-card/Scene.svelte')).toBeInstanceOf(
			ImportOutsideSceneRoot
		);
		expect(dep('/elsewhere/x.js', '/elsewhere/x.js')).toBeInstanceOf(ImportOutsideSceneRoot);
	});

	it('판정을 지나지 않은 파일: 허브의 설치와 scene-kit 만 받는다. 장면 뿌리와 내용 설치도 판정 없이는 받지 않는다', () => {
		const file = (target: string) => judgeUntracedFile(path(target), ImportSpec.of(target), SceneName.of('lerp-card'), hub);
		expect(file('/hub/node_modules/.pnpm/svelte@5/node_modules/svelte/src/index.js')).toBeInstanceOf(Accepted);
		expect(file('/hub/src/scene-kit/media.ts')).toBeInstanceOf(Accepted);
		expect(file('/content/scenes/lerp-card/main.css')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(file('/content/node_modules/.pnpm/katex@1/node_modules/katex/katex.css')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(file('/content/outside.css')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(file('/hub/src/slices/x.ts')).toBeInstanceOf(HubInternalImport);
		expect(file('/hub/src/scenes/title/Scene.svelte')).toBeInstanceOf(HubInternalImport);
	});
});

// 장면 파일의 금지 API 검사(빌드의 forbidden-api). 모듈 이름의 판정은 forbiddenModule, 코드의 판정은 scanCodeFile 이 한다.
// 같은 코드를 .ts 파일과 Svelte 의 인스턴스 스크립트에 두어 두 읽기(TypeScript, svelte/compiler)가 모두 찾는지 본다.
const inTs = (code: string) => scanCodeFile('helper.ts', `${code};\n`);
const inSvelte = (code: string) => scanCodeFile('Scene.svelte', `<script lang="ts">\n${code};\n</script>\n\n<p>x</p>\n`);

describe('금지 API', () => {
	it.each([
		['new Date()', ['new Date']],
		['Reflect.get(globalThis, "setTimeout")', ['setTimeout']],
		['eval("1")', ['eval']],
		['new Function("")', ['Function']],
		['function f({ now } = Date) {}', ['Date.now']],
		['import(name)', ['import()']]
	])('%s 를 forbidden-api 로 거절한다', async (code, apis) => {
		expect(await inTs(code), '.ts').toEqual({ apis });
		expect(await inSvelte(code), 'Svelte').toEqual({ apis });
	});

	it('같은 갈래라도 시계·평가에 닿지 않는 꼴은 찾지 않는다', async () => {
		// 인자가 있는 new Date 는 정해진 시각이다. 타입 자리의 Function, 문자열·템플릿으로 적은 import() 는 빌드가 따라간다
		const code = [
			'const epoch = new Date(0)',
			'const run = (f: Function): unknown => f',
			"const a = import('./a.ts')",
			'const b = (n: string) => import(`./parts/${n}.ts`)',
			"const c = Reflect.get(target, 'value')",
			// 타입 멤버의 이름은 부르는 것이 아니다
			'type T = { eval: number; setTimeout(): void }',
			// 골라 부를 함수를 객체에 담아 그 객체에서 꺼내는 것은 계산한 이름으로 전역 객체를 읽는 것이 아니다
			"const ops = { sin: Math.sin, cos: Math.cos }; const pick = (op: 'sin' | 'cos') => ops[op](1)"
		].join(';\n');
		expect(await inTs(code), '.ts').toEqual({ apis: [] });
		expect(await inSvelte(code), 'Svelte').toEqual({ apis: [] });
	});

	it("'svelte/transition'·'svelte/animate' import 와 transition:·in:·out:·animate: 지시자를 forbidden-api 로 거절한다", async () => {
		// 지시자가 만드는 움직임은 element.animate() 의 Animation 이라 CSSAnimation·CSSTransition 이 아니다. 엔진이 기준 시각에 맞추지 못한다
		for (const name of ['svelte/transition', 'svelte/animate', 'svelte/motion']) {
			expect(forbiddenModule(ImportSpec.of(name))?.text, name).toBe(name);
		}
		for (const name of ['svelte', 'svelte/store', 'svelte/transition-x', './svelte/transition']) {
			expect(forbiddenModule(ImportSpec.of(name)), name).toBeNull();
		}
		expect(await inTs("import { fade } from 'svelte/transition'")).toEqual({ apis: ['svelte/transition'] });
		expect(await inTs("export { flip } from 'svelte/animate'")).toEqual({ apis: ['svelte/animate'] });
		expect(await inSvelte("const t = import('svelte/transition')")).toEqual({ apis: ['svelte/transition'] });
		const markup = [
			'<p transition:fade>a</p>',
			'<p in:fly>b</p>',
			'<p out:fade|global>c</p>',
			'{#each items as item (item)}<li animate:flip>{item}</li>{/each}'
		].join('\n');
		const scanned = await scanCodeFile('Scene.svelte', `<script lang="ts">\nlet items = [1, 2];\n</script>\n\n${markup}\n`);
		expect(scanned).toEqual({ apis: ['transition:fade', 'in:fly', 'out:fade', 'animate:flip'] });
	});

	it('별칭을 13번 거친 시계도 잡는다', async () => {
		// 뒤에서 앞으로 이은 고리라 한 번 훑을 때 별칭 하나씩만 배운다
		const chain = Array.from({ length: 13 }, (_, i) => `const a${13 - i} = ${i === 12 ? 'Date' : `a${12 - i}`}`);
		const code = [...chain, 'const t = a13.now()', 'const u = new a13()'].join(';\n');
		expect(await inTs(code), '.ts').toEqual({ apis: ['Date.now', 'new Date'] });
		expect(await inSvelte(code), 'Svelte').toEqual({ apis: ['Date.now', 'new Date'] });
		// 한 이름에 두 객체를 번갈아 넣어도 둘 다 막는 쪽으로 본다
		const swapped = ['let m = Math', 'm = performance', 'export const r = m.random() + m.now()'].join(';\n');
		expect(await inTs(swapped)).toEqual({ apis: ['Math.random', 'performance.now'] });
	});
});
