import { expect, it } from 'vitest';
import type { GenerationsJson } from './generation.wire.ts';
import { sceneLinks } from './scene-links.server.ts';
import { scenePathKey } from './scene-source.server.ts';

const meta = (id: string, variantOf: string | null = null) =>
	({ id, version: 1, name: '이름 ' + id, kind: 'slide', fields: {}, anchors: [], beats: null, beatDur: 400, continuable: false, variantOf });
const built = (scenes: ReturnType<typeof meta>[], inputs: Record<string, string[]> | null, ok = true, settled = true): GenerationsJson & { settled: boolean } => ({
	settled,
	generation: {
		dir: '/cache/g', themeErrors: [],
		manifest: {
			id: '0123456789abcdef', player: { html: '', js: '', css: [] }, themes: {},
			scenes: Object.fromEntries(scenes.map((value) => [value.id, { js: '', css: [], preview: null, meta: value }])),
			...(inputs && { sceneInputs: Object.entries(inputs).map(([path, ids]): [string, string[]] => [scenePathKey('content', path), ids]) })
		}
	},
	lastBuild: ok ? { ok: true, generation: '0123456789abcdef', themeErrors: [] } : { ok: false, errors: [] }
});
const pinned = `chart@${'0a'.repeat(20)}`;

it('변형은 원본이, 다른 장면의 파일을 불러 쓰는 장면은 그 장면이 있어야 한다', () => {
	const current = built([meta('map'), meta('map--dense', 'map'), meta('chart')], {
		'scenes/map/Scene.svelte': ['map'], ['scenes/map/' + '축'.normalize('NFD') + '.ts']: ['map', 'chart']
	});
	expect(sceneLinks(['scenes/map/Scene.svelte', 'scenes/map/' + '축'.normalize('NFC') + '.ts', 'scenes/map/notes.md'], current)).toEqual([
		{ id: 'chart', name: '이름 chart', needs: ['map'] }, { id: 'map', name: '이름 map', needs: [] },
		{ id: 'map--dense', name: '이름 map--dense', needs: ['map'] }
	]);
});

it('커밋에 묶은 장면은 그 커밋의 파일로 그리므로 싣지 않는다', () => {
	const current = built([meta('map'), { ...meta('chart'), id: pinned }], { 'scenes/map/axis.ts': ['map', pinned] });
	expect(sceneLinks(['scenes/map/axis.ts'], current)?.map(({ id }) => id)).toEqual(['map']);
});

it('세대가 지금 파일의 것이 아니거나 빌드가 실패했거나 입력을 적지 않은 옛 세대이면 가리지 않는다', () => {
	const scenes = [meta('map')];
	expect([
		sceneLinks([], built(scenes, {}, true, false)), sceneLinks([], built(scenes, {}, false)), sceneLinks([], built(scenes, null)),
		sceneLinks([], { generation: null, lastBuild: null, settled: true })
	]).toEqual([null, null, null, null]);
	expect(sceneLinks([], built(scenes, {}))).toHaveLength(1);
});
