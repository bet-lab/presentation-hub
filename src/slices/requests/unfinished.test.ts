/** 지우기 전에 세는 요청이다. 한 칸이 틀렸다고 가리키는 자료를 쓰지 않는 것으로 보면 그 자료가 지워진다. */
import { expect, it } from 'vitest';
import { unfinishedRequests } from './unfinished.wire.ts';

const file = (path: string, value: unknown) => ({ path, decoded: { ok: true as const, value } });
const request = { id: 'x', at: '2026-12-27T00:00:00Z', target: { scene: 'wave' }, text: '색을 바꿔 주세요', status: 'open' };

it('완료하지 않은 요청의 글과 대상을 주고, 시각이나 상태가 틀린 요청도 센다', () => {
	expect(unfinishedRequests([
		file('decks/book/requests/a.json', request), file('decks/book/requests/b.json', { ...request, status: 'done', reply: '바꿨습니다' }),
		file('decks/book/requests/c.json', { ...request, at: 'yesterday' }), file('library/requests/d.json', { target: { item: 'asset-a' }, status: '모름' })
	])).toEqual({ ok: true, requests: [
		{ text: request.text, target: { scenes: ['wave'] } }, { text: request.text, target: { scenes: ['wave'] } },
		{ text: 'library/requests/d.json', target: { scenes: [], item: 'asset-a' } }
	] });
});

it('자료를 가리키는 칸만 남기고, 꼴이 틀린 대상은 아무것도 가리키지 않는 것으로 본다', () => {
	const targets = [{ deck: 'book', segment: 'a' }, { item: 'asset-a', piece: 'x' }, { set: 'warm' }, { scene: 3 }, null, 'wave'];
	const read = unfinishedRequests(targets.map((target, index) => file(`library/requests/${index}.json`, { ...request, target })));
	expect(read.ok && read.requests.map(({ target }) => target)).toEqual([{}, { item: 'asset-a' }, { set: 'warm' }, {}, {}, {}].map((target) => ({ scenes: [], ...target })));
});

it('가리킨 물체를 그린 파일의 장면도 센다. 슬라이드를 다른 장면으로 바꾸면 구간만으로는 그 장면을 알 수 없다', () => {
	const code = (file: string, ...by: string[]) => ({ name: '글', code: { file, line: 3, by: by.map((other) => ({ file: other, line: 1 })) } });
	const targets = [
		{ segment: 'a', object: code('scenes/wave/Scene.svelte') },
		{ segment: 'a', marks: [{ n: 1, object: code('scenes/dense/part/Line.svelte', 'scenes/grid/Scene.svelte') }, { n: 2, object: code('scenes/dense/Scene.svelte') }] },
		// 커밋에 묶은 장면의 캔버스는 빌드 폴더 안의 자리로 적힌다.
		{ segment: 'a', object: code(`pinned/${'0a'.repeat(20)}/scenes/river/mount.ts`, './scenes/lake/scenes/deep/part.ts') },
		// 장면이 data-code를 직접 적으면 경로의 꼴은 장면이 정한 그대로다.
		{ segment: 'a', object: code('scenes/./sky/Scene.svelte', 'scenes//sea/Scene.svelte', 'scenes/sky/../hill/Scene.svelte') },
		// 대소문자를 가르지 않는 디스크에서는 다르게 적어도 같은 파일이다. 장면 이름은 모두 소문자다.
		{ segment: 'a', object: code('scenes/sky/../Hill/Scene.svelte', 'Scenes/sea/Scene.svelte') },
		// data는 장면이 물체에 붙인 자료다. 그 이름이 file이어도 그린 파일이 아니다.
		{ segment: 'a', object: { ...code('scenes/grid/Scene.svelte'), data: { file: 'https://example.org/scenes/wave/photo.jpg' } } },
		{ segment: 'a', object: code('hub/src/scenes/cover/Scene.svelte') }, { segment: 'a', object: { name: '글', code: { file: 3 } } }
	];
	const read = unfinishedRequests(targets.map((target, index) => file(`decks/book/requests/${index}.json`, { ...request, target })));
	expect(read.ok && read.requests.map(({ target }) => target.scenes)).toEqual([['wave'], ['dense', 'grid'], ['river', 'lake'], ['sky', 'sea', 'hill'], ['hill', 'sea'], ['grid'], [], []]);
});

it('아주 깊게 겹친 칸이 있는 요청도 대상을 센다', () => {
	const target: unknown = JSON.parse(`{ "item": "asset-a", "more": ${'['.repeat(20_000)}${']'.repeat(20_000)} }`);
	expect(unfinishedRequests([file('library/requests/a.json', { ...request, target })])).toMatchObject({ ok: true, requests: [{ target: { item: 'asset-a' } }] });
});

it.each([['JSON이 아닌 파일', { ok: false as const }], ['객체가 아닌 값', { ok: true as const, value: [request] }], ['빈 값', { ok: true as const, value: null }]])(
	'%s은 무엇을 가리키는지 알 수 없으므로 그 경로를 알린다', (_, decoded) => {
		const path = 'decks/book/requests/broken.json';
		expect(unfinishedRequests([file('library/requests/a.json', request), { path, decoded }])).toEqual({ ok: false, path });
	});
