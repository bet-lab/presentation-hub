/** 장면이 부를 수 있는 파일을 글만 읽고 넉넉히 가린다. 빠뜨리면 달라진 장면을 같다고 하게 되므로, 모르는 자리는 모른다고 답해야 한다. */
import { describe, expect, it } from 'vitest';
import { sceneFiles } from './scene-files.server.ts';

const OWN = { 'one/scene.ts': 'export default {};', 'one/Scene.svelte': '<p>장면</p>', 'two/scene.ts': 'export default {};', '_kit/other.ts': 'other' };

/** 이름마다 내용을 그대로 식별자로 쓴다. link: 로 시작하면 심링크다 */
const names = (files: Record<string, string>, scene = 'one'): string[] | null => {
	const list = Object.entries(files).map(([path, text]) => ({ path, oid: text, size: text.length, link: text.startsWith('link:') }));
	return sceneFiles(list, (oid) => oid)(scene)?.map(({ path }) => path) ?? null;
};
const reached = (text: string, more: Record<string, string> = {}, at = 'one/Scene.svelte') =>
	names({ ...OWN, ...more, [at]: text })?.filter((path) => !['one/scene.ts', 'one/Scene.svelte'].includes(path)) ?? null;
const svelte = (code: string) => `<script lang="ts">\n${code}\n</script>\n<p>장면</p>\n`;

describe('부를 수 있는 파일', () => {
	it('제 폴더의 파일은 모두 넣고, 부르지 않는 공용 파일과 다른 장면은 뺀다', () => {
		expect(names({ ...OWN, 'one/notes/plan.md': '적어 둔 글' })).toEqual(['one/Scene.svelte', 'one/notes/plan.md', 'one/scene.ts']);
	});

	it('공용 파일이 다시 부르는 파일까지 따라간다', () => {
		const files = { '_kit/draw.ts': `import { a } from "./math/size";`, '_kit/math/size.ts': `export * from '../deep.js';`, '_kit/deep.ts': 'deep' };
		expect(reached(svelte(`import { draw } from '../_kit/draw.ts';`), files)).toEqual(['_kit/deep.ts', '_kit/draw.ts', '_kit/math/size.ts']);
	});

	it.each([
		['확장자를 뺀 이름', `import x from '../_kit/a';`, ['_kit/a.ts']],
		['js 로 적은 ts', `import x from '../_kit/a.js';`, ['_kit/a.ts']],
		['폴더의 index', `import x from '../_kit/dir';`, ['_kit/dir/index.ts']],
		['나중에 부르는 모듈', `const x = import('../_kit/a.ts');`, ['_kit/a.ts']],
		['줄을 바꿔 적은 이름', `import {\n\tx\n} from\n\t'../_kit/a.ts';`, ['_kit/a.ts']],
		['물음표가 붙은 이름', `import x from '../_kit/pic.png?url';`, ['_kit/pic.png']],
		['빈칸과 따옴표가 든 이름', `import x from "../_kit/it's my.png";`, [`_kit/it's my.png`]],
		['다른 글의 따옴표 바로 뒤', `const y = 'it' + "'../_kit/a.ts'";`, ['_kit/a.ts']]
	])('%s', (_, code, expected) => {
		const files = { '_kit/a.ts': 'a', '_kit/dir/index.ts': 'index', '_kit/pic.png': 'png', [`_kit/it's my.png`]: 'mine' };
		expect(reached(svelte(code), files)).toEqual(expected);
	});

	it('점만 적은 이름은 그 폴더의 index 로 보고, 점으로 글을 나누는 코드는 폴더를 끌어들이지 않는다', () => {
		const files = { '_kit/a.ts': `import x from '.'; const y = 'a.b'.split('.');`, '_kit/index.ts': `import z from '..';`, 'index.ts': 'root' };
		expect(reached(svelte(`import { a } from '../_kit/a.ts';`), files)).toEqual(['_kit/a.ts', '_kit/index.ts', 'index.ts']);
	});

	it.each([
		['css 파일', '_kit/paper.css', `.paper { background: url(grain.svg); }`],
		['점 없이 부르는 css', '_kit/paper.css', `@import 'grain.svg';`],
		['컴포넌트의 스타일', '_kit/Frame.svelte', `<style>.a { background: image-set('grain.svg' 1x); }</style>`]
	])('점 없이 적은 스타일의 이름은 그 폴더를 모두 넣는다: %s', (_, path, text) => {
		expect(reached(svelte(`import '../${path}';`), { [path]: text, '_kit/grain.svg': '<svg/>' }))
			.toEqual([path, '_kit/grain.svg', '_kit/other.ts'].sort());
	});

	it('코드에 적은 이름과 커밋의 파일 이름이 한글 자모만 다르게 적혔어도 그 파일을 넣는다', () => {
		const path = '_kit/그림.ts'.normalize('NFD');
		expect(reached(svelte(`import x from '../_kit/그림.ts';`), { [path]: 'a' })).toEqual([path]);
		expect(reached(svelte(`import x from '../${path}';`), { '_kit/그림.ts': 'a' })).toEqual(['_kit/그림.ts']);
	});

	it('그림 안의 요소를 가리키는 url 은 파일이 아니다', () => {
		const files = { '_kit/Frame.svelte': `<rect fill="url(#ink)" />\n<style>.a { mask: url( "#cut" ); }</style>` };
		expect(reached(svelte(`import Frame from '../_kit/Frame.svelte';`), files)).toEqual(['_kit/Frame.svelte']);
	});
});

describe('글만으로 알 수 없으면 null 이다', () => {
	it.each([
		['여러 파일을 부르는 자리', `const all = import.meta.glob('../_kit/*.ts');`],
		['주소를 만드는 자리', `const at = new URL('../_kit/a.ts', import.meta.url);`],
		['이름을 만들어 부르는 자리', 'const x = import(`../_kit/${name}.ts`);'],
		['변수로 부르는 자리', 'const x = import(name);'],
		['숨겨 적은 점', String.raw`import x from '\x2e\x2e/_kit/a.ts';`],
		['이스케이프가 든 이름', String.raw`import x from '../_kit/\u0061.ts';`],
		['장면 폴더 밖', `import x from '../../lib/a.ts';`],
		['점 없이 시작해 위로 올라가는 이름', `const x = 'pics/../../_kit/a.ts';`]
	])('%s', (_, code) => {
		expect(reached(svelte(code), { '_kit/a.ts': 'a' })).toBeNull();
	});

	it.each([
		['따로 변환하는 스타일', { '_kit/a.scss': `@use 'other';` }, `import '../_kit/a.scss';`],
		['제 폴더의 심링크', { 'one/link': 'link:../_kit' }, `const x = 1;`],
		['부르는 파일이 심링크', { '_kit/a.ts': 'link:b.ts' }, `import x from '../_kit/a.ts';`],
		['심링크 폴더를 지나는 이름', { '_more': 'link:_kit' }, `import x from '../_more/other.ts';`]
	])('%s', (_, files, code) => {
		expect(reached(svelte(code), files)).toBeNull();
	});

	it('부르지 않는 공용 파일에 알 수 없는 자리가 있어도 상관없다', () => {
		expect(reached(svelte(`import x from '../_kit/a.ts';`), { '_kit/a.ts': 'a', '_kit/loose.ts': 'import.meta.glob("./*")' })).toEqual(['_kit/a.ts']);
	});
});
