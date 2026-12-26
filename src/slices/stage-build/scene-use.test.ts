import { expect, it } from 'vitest';
import type { GenerationsJson } from './generation.wire.ts';
import { scenePathKey } from './scene-source.server.ts';
import { sceneUse } from './scene-use.server.ts';

const built = (
	scenes: string[], inputs: Record<string, string[]> | null, ok = true, settled = true, id = '0123456789abcdef'
): GenerationsJson & { settled: boolean } => ({
	settled,
	generation: {
		dir: '/cache/g', themeErrors: [],
		manifest: {
			id, player: { html: '', js: '', css: [] }, themes: {},
			scenes: Object.fromEntries(scenes.map((id) => [id, { js: '', css: [], preview: null, meta: {} }])),
			...(inputs && { sceneInputs: Object.entries(inputs).map(([path, ids]): [string, string[]] => [scenePathKey('content', path), ids]) })
		}
	},
	lastBuild: ok ? { ok: true, generation: id, themeErrors: [] } : { ok: false, errors: [] }
});

it('두 세대에서 그 파일을 쓰는 장면을 모으고, 아는 장면의 쓰지 않는 파일은 빈 목록이다', () => {
	const live = built(['title', 'chart'], { 'scenes/shared/axis.ts': ['chart'], 'scenes/title/old.ts': ['title'] });
	const trial = built(['title', 'chart'], { 'scenes/shared/axis.ts': ['title'], ['scenes/title/' + '축'.normalize('NFD') + '.ts']: ['title'] });
	const paths = ['scenes/shared/axis.ts', 'scenes/title/old.ts', 'scenes/title/' + '축'.normalize('NFC') + '.ts', 'scenes/title/notes.md'];
	expect(sceneUse(paths, live, trial).scenes).toEqual([['chart', 'title'], ['title'], ['title'], []]);
});

it('커밋에 묶은 장면은 원래 장면의 이름으로 센다', () => {
	const pinned = `chart@${'0a'.repeat(20)}`;
	const live = built([pinned], { 'scenes/shared/axis.ts': [pinned, 'chart', 'title'] });
	expect(sceneUse(['scenes/shared/axis.ts', 'scenes/chart/notes.md'], live).scenes).toEqual([['chart', 'title'], []]);
});

it('어느 세대도 모르는 장면이거나 입력을 적지 않은 옛 세대이면 알 수 없다고 답한다', () => {
	expect(sceneUse(['scenes/fresh/Scene.svelte'], built(['title'], {})).scenes).toEqual([null]);
	expect(sceneUse(['scenes/title/Scene.svelte'], built(['title'], null)).scenes).toEqual([null]);
	expect(sceneUse(['scenes/title/Scene.svelte'], { generation: null, lastBuild: null, settled: true }).scenes).toEqual([null]);
});

it('실험의 마지막 빌드만 실패로 센다', () => {
	expect(sceneUse([], built([], {}, false), built([], {})).failed).toBe(false);
	expect(sceneUse([], built([], {}), built([], {}, false)).failed).toBe(true);
});

it('두 세대가 모두 지금 파일의 것일 때만 가린 장면을 믿는다. 빌드가 실패한 쪽은 기다려도 달라지지 않으므로 따로 알린다', () => {
	const [now, old, failed] = [built([], {}), built([], {}, true, false), built([], {}, false, false)];
	const unbuilt = { generation: null, lastBuild: null, settled: true };
	expect([[now, now], [now, old], [old, now], [now, unbuilt], [unbuilt, now], [now, failed], [failed, now]].map((pair) => sceneUse([], ...pair).settled))
		.toEqual([true, false, false, false, false, true, true]);
});

it('라이브와 실험의 세대 이름을 함께 알리고, 아직 짓지 않은 쪽은 비운다', () => {
	const [live, trial] = [built([], {}), built([], {}, true, true, 'fedcba9876543210')];
	const unbuilt = { generation: null, lastBuild: null, settled: true };
	expect([[live, trial], [unbuilt, trial], [live, unbuilt]].map((pair) => sceneUse([], ...pair).built)).toEqual([
		{ now: '0123456789abcdef', next: 'fedcba9876543210' }, { now: '', next: 'fedcba9876543210' }, { now: '0123456789abcdef', next: '' }
	]);
});
