// 편집 화면이 버전을 그릴 장면을 고르는 규칙이 재생·저장·명령이 쓰는 규칙과 같은지 본다. 슬라이스끼리 서로 들이지 않아 두 곳에 있다.
import { expect, it } from 'vitest';
import { sceneIn } from '../../src/slices/deck-editing/take-view.client.ts';
import { drawnScene } from '../../src/slices/timeline/index.ts';

it('편집 화면은 재생과 같은 장면을 고르고, 세대에 없는 장면은 그릴 수 없다고 본다', () => {
	const [built, failed, same] = ['a', 'b', 'c'].map((letter) => letter.repeat(40));
	const scenes = { board: {}, [`board@${built}`]: {}, [`gone@${built}`]: {} };
	const generation = { scenes, failedPins: [{ name: `board@${failed}`, message: '짓지 못했다' }, { name: `lost@${built}`, message: '짓지 못했다' }] };
	const files = Object.fromEntries(Object.keys(scenes).map((name) => [name, { js: '', css: [] }]));
	const seen: (string | null)[] = [];
	for (const scene of ['board', 'gone', 'lost', `board@${built}`, `board@${failed}`]) {
		for (const at of [undefined, built, failed, same]) {
			const look = at === undefined ? { scene } : { scene, at };
			const wanted = drawnScene(look, generation);
			const got = sceneIn({ ...generation, scenes: files })(look);
			expect(got, `${scene} ${at}`).toBe(wanted !== null && Object.hasOwn(scenes, wanted) ? wanted : null);
			seen.push(got);
		}
	}
	expect(new Set(seen)).toEqual(new Set(['board', `board@${built}`, `gone@${built}`, null]));
});
