import { describe, expect, it } from 'vitest';
import {
	Accepted,
	HubInternalImport,
	HubPlaces,
	ImportOutsideSceneRoot,
	ResolveAsPath,
	ResolveFrom,
	SceneImporter
} from './build.model.ts';
import { FsPath, ImportSpec, SceneName } from './generation.values.ts';
import { judgeTarget, routeImport } from './import-rule.decide.ts';

const path = (raw: string): FsPath => {
	const parsed = FsPath.parse(raw);
	if (!(parsed instanceof FsPath)) throw new Error(`시험의 경로가 절대 경로가 아니다: ${raw}`);
	return parsed;
};

const hub = new HubPlaces(path('/hub'), path('/hub/src'));
const content = new SceneImporter(SceneName.of('lerp-card'), path('/content/scenes'), path('/content'));
const hubScene = new SceneImporter(SceneName.of('title'), path('/hub/src/scenes'), path('/hub'));

const route = (spec: string, importer = content) => routeImport(ImportSpec.of(spec), importer, hub);
const judge = (target: string, spec: string, importer = content) =>
	judgeTarget(path(target), ImportSpec.of(spec), importer, hub);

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
});
