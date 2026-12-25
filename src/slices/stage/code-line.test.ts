import { describe, expect, it } from 'vitest';
import { codePlace, createCodeLines } from './code-line.client.ts';

const CHUNK = 'http://127.0.0.1:4000/g/0123456789abcdef/scenes/load.js';
const MAP = {
	version: 3, sources: ['scenes/load/mount.ts', 'hub/src/scene-kit/draw-object.ts'], names: [],
	// 첫째 줄: 0칸부터 mount.ts 5줄, 10칸부터 draw-object.ts 1줄. 둘째 줄: 비었다. 셋째 줄: 5칸부터 mount.ts 41줄
	mappings: 'AAIA,UCJA;;KDwCA'
};
/** 받은 주소를 적고 그 주소의 소스맵을 준다 */
function lines(maps: Record<string, unknown>) {
	const asked: string[] = [];
	const read = createCodeLines(async (url) => {
		asked.push(url);
		if (!(url in maps)) throw new Error('끊겼다');
		return maps[url];
	});
	return { ...read, asked };
}

describe('codePlace', () => {
	it('내용 리포의 파일과 허브에 든 장면의 파일만 고칠 자리로 읽는다', () => {
		for (const text of ['scenes/load/Scene.svelte:12', 'scenes/load/Scene.svelte:12:7']) {
			expect(codePlace(text), text).toEqual({ file: 'scenes/load/Scene.svelte', line: 12 });
		}
		expect(codePlace('hub/src/scenes/title/Scene.svelte:3')).toEqual({ file: 'hub/src/scenes/title/Scene.svelte', line: 3 });
		for (const other of ['hub/src/slices/stage/fit.client.ts:3', 'node_modules/three/build/three.module.js:9', 'index.js:1', '\0rolldown/runtime.js:1', 'scenes/load/Scene.svelte', '']) {
			expect(codePlace(other), other).toBeNull();
		}
	});
});

describe('createCodeLines', () => {
	it.each([
		['Chrome', [`Error`, `    at paint (${CHUNK}:1:4)`, `    at drawObject (${CHUNK}:1:12)`, `    at Object.update (${CHUNK}:3:9)`, `    at ${CHUNK}:3:2`]],
		['WebKit', [`paint@${CHUNK}:1:4`, `drawObject@${CHUNK}:1:12`, `update@${CHUNK}:3:9`, `@${CHUNK}:3:2`, '[native code]']]
	])('%s의 스택에서 장면의 줄만 안쪽부터 읽는다', async (_, rows) => {
		const { load, places } = lines({ [`${CHUNK}.map`]: MAP });
		const stack = rows.join('\n');
		await load([stack]);
		// 넷째 줄은 매핑이 시작하기 전의 칸이라 어디인지 모른다
		expect(places(stack)).toEqual([{ file: 'scenes/load/mount.ts', line: 5 }, { file: 'scenes/load/mount.ts', line: 41 }]);
	});

	it('소스맵은 청크마다 한 번만 받고, 받지 못했으면 다음에 다시 받는다', async () => {
		const maps: Record<string, unknown> = {};
		const { load, places, asked } = lines(maps);
		const stack = `at paint (${CHUNK}:1:4)`;
		await load([stack]);
		expect(places(stack)).toEqual([]);
		maps[`${CHUNK}.map`] = MAP;
		await load([stack, stack]);
		await load([stack]);
		expect(places(stack)).toEqual([{ file: 'scenes/load/mount.ts', line: 5 }]);
		expect(asked).toEqual([`${CHUNK}.map`, `${CHUNK}.map`]);
	});

	it('소스맵이 아닌 것을 받으면 자리를 모르는 것으로 둔다', async () => {
		for (const bad of [null, '<html>', {}, { sources: [1], mappings: 'AAIA' }, { sources: ['scenes/load/mount.ts'] }]) {
			const { load, places } = lines({ [`${CHUNK}.map`]: bad });
			await load([`at paint (${CHUNK}:1:4)`]);
			expect(places(`at paint (${CHUNK}:1:4)`)).toEqual([]);
		}
	});
});
