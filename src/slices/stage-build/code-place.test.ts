import { describe, expect, it } from 'vitest';
import { asWritten, markCode, withoutMarks } from './code-place.server.ts';

const DIR = '/빌드 폴더';

/** 빌드가 그 파일을 읽을 때 바꾸는 글. 자리를 달지 않는 파일이면 null 이다 */
async function marked(file: string, code: string): Promise<string | null> {
	const texts = new Map<string, string>();
	const { transform } = await markCode(DIR, texts);
	if (typeof transform !== 'object') throw new Error('transform 이 없다');
	const made: unknown = await Reflect.apply(transform.handler, {}, [code, `${DIR}/${file}`]);
	expect(made).toEqual(texts.has(file) ? { code: texts.get(file), map: null } : null);
	return texts.get(file) ?? null;
}

describe('markCode', () => {
	const scene = [
		'<script lang="ts">',
		"\tconst names = ['<b>', '둘'];",
		'</script>',
		'',
		'<ul class="names">',
		'\t{#each names as name (name)}<li>{name}</li><li',
		'\t\ttitle="다음 줄">{name}</li>{/each}',
		'</ul>',
		'<svg><circle r="4" /></svg>',
		'{#snippet row()}<i data-code="직접 적은 것"></i>{/snippet}',
		''
	].join('\n');

	it('요소마다 적힌 파일과 줄, 칸을 달고 줄은 더하지 않는다. 이미 적은 요소와 글 속의 태그는 그대로 둔다', async () => {
		const code = await marked('content/scenes/names/Scene.svelte', scene) ?? '';
		expect([...code.matchAll(/<(\w+) data-code="([^"]*)"/g)].map(([, tag, place]) => [tag, place])).toEqual([
			['ul', 'scenes/names/Scene.svelte:5:1'], ['li', 'scenes/names/Scene.svelte:6:30'], ['li', 'scenes/names/Scene.svelte:6:45'],
			['svg', 'scenes/names/Scene.svelte:9:1'], ['circle', 'scenes/names/Scene.svelte:9:6'], ['i', '직접 적은 것']
		]);
		expect(withoutMarks(code)).toBe(withoutMarks(scene));
		expect(code.split('\n')).toHaveLength(scene.split('\n').length);
		// 글 앞에 BOM 을 둔 파일도 같은 자리에 단다
		expect(await marked('content/scenes/names/Scene.svelte', `\uFEFF${scene}`)).toBe(code);
	});

	it('허브에 든 장면은 hub/ 로 시작하는 이름으로 적고, 허브의 부품과 설치한 패키지에는 달지 않는다', async () => {
		expect(await marked('hub/src/scenes/title/Scene.svelte', '<h1>제목</h1>')).toBe('<h1 data-code="hub/src/scenes/title/Scene.svelte:1:1">제목</h1>');
		expect(await marked('hub/src/slices/stage/Presenter.svelte', '<h1>제목</h1>')).toBeNull();
		expect(await marked('content/node_modules/kit/Box.svelte', '<h1>제목</h1>')).toBeNull();
	});
});

describe('asWritten', () => {
	it('표시하지 않은 파일의 경고와 자리가 없는 경고는 그대로 둔다', () => {
		const bare = { code: 'options', message: '자리가 없다' };
		expect(asWritten(bare, '<p></p>')).toBe(bare);
		const placed = { ...bare, frame: '1: <p></p>\n   ^', start: { line: 1, column: 0, character: 0 }, end: { line: 1, column: 0, character: 0 } };
		expect(asWritten(placed, undefined)).toBe(placed);
	});
});
