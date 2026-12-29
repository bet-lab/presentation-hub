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

const drawn = (file: string, ...by: string[]) => ({ name: '글', code: { file, line: 3, by: by.map((other) => ({ file: other, line: 1 })) } });
/** 이 물체를 가리킨 요청이 쓰는 것으로 세는 장면이다. 경로에 나오는 다른 이름도 세지만, 그런 이름의 장면이 없으면 아무 일도 없다. */
function counted(target: object) {
	const read = unfinishedRequests([file('decks/book/requests/a.json', { ...request, target: { segment: 'a', ...target } })]);
	return read.ok && ['wave', 'grid', 'dense', 'glass', 'sky', 'pan-board--dense'].filter((id) => read.requests[0].target.scenes.includes(id));
}

it('가리킨 물체를 그린 파일의 장면도 센다. 슬라이드를 다른 장면으로 바꾸면 구간만으로는 그 장면을 알 수 없다', () => {
	expect(counted({ object: drawn('scenes/wave/Scene.svelte') })).toEqual(['wave']);
	expect(counted({ object: drawn('scenes/pan-board--dense/Scene.svelte') })).toEqual(['pan-board--dense']);
	expect(counted({ marks: [{ n: 1, object: drawn('scenes/dense/part/Line.svelte', 'scenes/grid/Scene.svelte') }, { n: 2, object: drawn('scenes/dense/Scene.svelte') }] }))
		.toEqual(['grid', 'dense']);
	// data는 장면이 물체에 붙인 자료다. 그 이름이 file이어도 그린 파일이 아니다.
	expect(counted({ object: { ...drawn('scenes/grid/Scene.svelte'), data: { file: 'https://example.org/scenes/wave/photo.jpg' } } })).toEqual(['grid']);
	expect(counted({ object: { name: '글', code: { file: 3 } } })).toEqual([]);
});

// 커밋에 묶은 장면의 캔버스는 빌드 폴더 안의 자리로 적힌다. 장면이 data-code를 직접 적으면 꼴이 정해져 있지 않다. macOS의 디스크는 대소문자와 ſ, ẞ를 가르지 않는다.
it.each([
	`pinned/${'0a'.repeat(20)}/scenes/glass/mount.ts`, './scenes/glass/scenes/deep/part.ts', 'scenes/./glass/Scene.svelte', 'scenes//glass/Scene.svelte',
	'scenes/grid-old/../glass/Scene.svelte', 'Scenes/Glass/Scene.svelte', '../Scenes/scenes/glass/Scene.svelte', '/Users/me/Scenes/talk/scenes/glass/Scene.svelte',
	'../Hub/scenes/glass/Scene.svelte', 'hub/../scenes/glass/Scene.svelte', 'ſcenes/glaſſ/Scene.svelte', 'scenes/glaẞ/Scene.svelte'
])('경로를 어떻게 적어도(%s) 그 장면을 센다', (path) => {
	expect(counted({ object: drawn(path) })).toEqual(['glass']);
	expect(counted({ marks: [{ n: 1, object: drawn('scenes/sky/Scene.svelte', path) }] })).toEqual(['glass', 'sky']);
});

it('파일 이름은 장면의 이름으로 보지 않는다. `wave@2x`를 넘기면 쓰는 곳을 세는 쪽이 커밋에 묶은 `wave`로 읽는다', () => {
	const read = unfinishedRequests([file('decks/book/requests/a.json', { ...request, target: { segment: 'a', object: drawn('scenes/grid/../Wave@2x.svelte') } })]);
	expect(read.ok && read.requests[0].target.scenes).toEqual(['scenes', 'grid']);
});

it('마디가 아주 많은 경로가 있는 요청도 대상을 센다', () => {
	expect(counted({ object: drawn(`scenes/${'a/'.repeat(200_000)}wave/Scene.svelte`) })).toEqual(['wave']);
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

it('라이브 참고 그림의 코드와 테마 견본의 코드는 이 작업 공간에서 고치거나 지울 장면이 아니다', () => {
	expect(counted({ marks: [{ object: drawn('scenes/grid/Scene.svelte') }], reference: { marks: [{ object: drawn('scenes/wave/Scene.svelte') }] } }))
		.toEqual(['grid']);
	expect(counted({ focus: { marks: [{ object: drawn('scenes/wave/Scene.svelte') }] } })).toEqual([]);
});
