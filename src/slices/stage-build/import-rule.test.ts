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
	judgeBundledFile,
	judgeDependencyTarget,
	judgePackageTarget,
	judgeTarget,
	routeDependencyImport,
	routeImport
} from './import-rule.decide.ts';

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

	it('빌드가 읽은 파일: 그 장면 뿌리(건너뛰는 마디 밖), 그 뿌리의 설치, 허브의 설치와 scene-kit 만 받는다', () => {
		const file = (target: string, importer = content) =>
			judgeBundledFile(path(target), ImportSpec.of(target), importer, hub);
		expect(file('/content/scenes/lerp-card/main.css')).toBeInstanceOf(Accepted);
		expect(file('/content/scenes/_shared/x.svg')).toBeInstanceOf(Accepted);
		expect(file('/content/node_modules/.pnpm/katex@1/node_modules/katex/katex.css')).toBeInstanceOf(Accepted);
		expect(file('/hub/node_modules/.pnpm/svelte@5/node_modules/svelte/src/index.js')).toBeInstanceOf(Accepted);
		expect(file('/hub/src/scene-kit/media.ts')).toBeInstanceOf(Accepted);
		expect(file('/content/scenes/lerp-card/.lib/x.css')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(file('/content/scenes/lerp-card/node_modules/x.css')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(file('/content/outside.css')).toBeInstanceOf(ImportOutsideSceneRoot);
		expect(file('/hub/src/slices/x.ts')).toBeInstanceOf(HubInternalImport);
		expect(file('/hub/src/apps/player/main.ts')).toBeInstanceOf(HubInternalImport);
		// 내용 장면에게 허브 장면 뿌리는 허브 내부다
		expect(file('/hub/src/scenes/title/Scene.svelte')).toBeInstanceOf(HubInternalImport);
		expect(file('/hub/src/scenes/title/Scene.svelte', hubScene)).toBeInstanceOf(Accepted);
	});
});
