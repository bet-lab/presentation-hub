/** 타일이 장면의 그림을 쓰는 항목이 있으면 그 장면은 쓰는 곳이 있는 것이다. 화면이 그리는 규칙과 어긋나지 않는지도 함께 본다. */
import { expect, it } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { sceneImage } from './pictures.client.ts';
import { sceneSources } from './scene-sources.server.ts';

const file = (path: string, value: unknown) => ({ path, bytes: new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)) });
const item: LibraryItemJson = {
	v: 1, id: 'site-wave', kind: 'site', title: '물결', collected: { at: '2026-12-27T00:00:00Z', how: 'scene:wave' }, tags: [], media: [], rights: { note: '직접 제작' }
};

it('타일에 그림을 내주는 장면을 쓰는 곳으로 알린다', () => {
	expect(sceneImage(item, { id: 'g', scenes: ['wave'], prefix: '', revision: 1 })).toMatch(/^\/scenes\/wave\/thumbnail/);
	expect(sceneSources([file('library/items/site-wave.json', item)])).toEqual({ ok: true, uses: [{ scene: 'wave', kind: '참고', title: '물결' }] });
});

it('항목, 묶음, 취향 메모가 어느 깊이에 적은 장면이든 화면이 부르는 종류와 이름으로 센다', () => {
	const pinned = `river@${'0a'.repeat(20)}`;
	expect(sceneSources([
		file('library/items/asset-a.json', { title: '무늬', detail: { from: [{ scene: pinned }, { scene: pinned }] }, collected: { how: '파일 올리기 · scene:none' } }),
		file('library/items/taste-b.json', { collected: { how: 'scene:grid' } }), file('library/sets/calm.json', { name: '차분한 것', scene: 'wave' }),
		file('library/statements/s.json', { text: '선을 얇게 긋고 색은 두 가지만 써서 차분하게 보인다\n둘째 줄', scene: 'line' }),
		file('library/requests/r.json', { target: { scene: 'asked' } }), file('library/canvases/c/index.html', '<p>')
	])).toEqual({ ok: true, uses: [
		{ scene: pinned, kind: '애셋', title: '무늬' }, { scene: 'grid', kind: '취향 캔버스', title: 'taste-b' }, { scene: 'wave', kind: '묶음', title: '차분한 것' },
		{ scene: 'line', kind: '취향 메모', title: '선을 얇게 긋고 색은 두 가지만 써서 차분하…' }
	] });
});

it.each(['library/reasons.json', 'library/hub-tokens.json'])('장면을 적는 칸이 없는 %s도 읽지 못하면 그 경로를 알린다', (path) => {
	expect(sceneSources([file('library/items/site-wave.json', item), file(path, '{ "v": 1 }')])).toMatchObject({ ok: true, uses: [{ scene: 'wave' }] });
	expect(sceneSources([file('library/items/site-wave.json', item), file(path, '{bad')])).toEqual({ ok: false, path });
});

it.each([['JSON으로 읽지 못한', '{"collected":'], ['같은 칸을 두 번 적은', '{"collected":{"how":"scene:wave","how":"직접 제작"}}']])('%s 항목이 있으면 어느 파일인지 알린다', (_, text) => {
	expect(sceneSources([file('library/items/site-wave.json', item), file('library/items/site-cut.json', text)])).toEqual({ ok: false, path: 'library/items/site-cut.json' });
});
