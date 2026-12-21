/** 시험마다 공유하는 허브 한 대의 격리 내용. 실제 예제와 공용 시험 서버에는 장면을 더하지 않는다. */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HUB } from './build.ts';
import { deckJson, putDeck } from './decks.ts';

const morph = { kind: 'morph', ease: 'linear', dur: 1000 };
const between = { id: 'between', scene: 'placeholder', sceneVersion: 1, seed: 1, props: { name: '궤도', note: '회전과 이동' }, beats: [] };

/** 같은 구간을 그대로 옮겨 선언의 짝이 사라지는 덱과 되살아나는 덱을 만든다. */
export async function morphContent(root: string) {
	const put = (id: string, segments: unknown[]) => putDeck(root, id, deckJson({ id, title: id, segments }));
	for (const kind of ['dom', 'canvas']) {
		const scene = 'orbit-' + kind;
		const dir = join(root, 'scenes', scene);
		await mkdir(dir);
		const file = kind === 'dom' ? 'Scene.svelte' : 'mount.ts';
		await copyFile(join(HUB, 'tests/fixtures/morph', file), join(dir, file));
		await writeFile(join(dir, 'scene.ts'), `import { defineScene, text } from '@presentation-hub/scene-kit';
export default defineScene({
	id: '${scene}', version: 1, name: '궤도', kind: 'continuous', continuable: true, beatDur: 1000,
	anchors: ['heading', 'mark'], props: { side: text({ label: '방향' }), state: text({ label: '움직임' }) }
});`);
		const front = {
			id: 'front', scene, sceneVersion: 1, seed: 40, props: { side: 'left', state: 'still' },
			beats: [{ at: 0.5 }], range: [0, 0.5], part: 'orbit'
		};
		const back = {
			...front, id: 'back', range: [0.5, 1], beats: [{ at: 1 }], enter: { ...morph, kind: 'continue' }
		};
		const board = { id: 'board', scene, sceneVersion: 1, seed: 80, props: { side: 'right', state: 'still' }, beats: [] };
		const left = { ...front, props: { side: 'left', state: 'motion' } };
		const right = { ...board, enter: morph };
		// 0·1 앞부분, 2 모핑 도착 또는 사이 장면, 3·4 이어 가기의 도착과 끝.
		await put(kind + '-move', [left, right]);
		await put(kind + '-continue', [front, board, back]);
		await put(kind + '-partial', [left, { ...right, props: { side: 'right', state: 'partial' } }]);
		if (kind === 'canvas') {
			for (const state of ['none', 'reject', 'delay']) {
				await put(state, [left, { ...right, props: { side: 'right', state } }]);
			}
			await put('seed', [front, board, { ...back, seed: 41 }]);
			await put('moved', [left, between, right]);
			await put('restored', [between, left, right]);
		}
	}
}
