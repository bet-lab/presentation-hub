import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Rolldown } from 'vite';
import { expect, it, onTestFinished } from 'vitest';
import { drawingCodes, withoutFolders } from '../../src/slices/stage-build/drawing-code.server.ts';
import { tempDir } from '../helpers/build.ts';

type Module = { code: string | null; to?: string[]; lazy?: string[] };

/** 장면은 사본 폴더에서, 내용의 패키지는 후보의 설치 폴더에서 온다. 두 자리는 빌드마다 다르다 */
const modulesOf = (dir: string): Record<string, Module> => ({
	[dir + '/scenes/card/scene.ts']: { code: `import "${dir}/scenes/card/note.ts"`, to: [dir + '/scenes/card/note.ts', '/packages/scale.js'] },
	[dir + '/scenes/card/note.ts']: { code: 'export const note = 1', lazy: ['/packages/late.js', '/installed' + dir + '/later.js'], to: ['/installed' + dir + '/color.js'] },
	['/installed' + dir + '/color.js']: { code: `import "/installed${dir}/hue.js"` },
	'/packages/scale.js': { code: 'scale', to: [dir + '/scenes/card/note.ts'] },
	'/packages/late.js': { code: 'late' },
	['/installed' + dir + '/later.js']: { code: 'later' },
	'/packages/other.js': { code: 'other' }
});

/** css는 붙는 차례대로의 CSS 파일, assets는 함께 쓰는 청크와 동적으로 부르는 청크가 하나씩 쓰는 자산 */
function codeOf(
	modules: Record<string, Module>, { dir = '/a', css = ['p{}'], assets = ['그림', '글꼴'], chunk = 'card.js' }: { dir?: string; css?: string[]; assets?: string[]; chunk?: string } = {}
): string | null {
	const sheets = css.map((_, n) => `sheet-${css.length - n}.css`);
	const chunkOf = (fileName: string, to: object) => ({
		type: 'chunk', fileName, facadeModuleId: dir + '/scenes/card/scene.ts', imports: [], dynamicImports: [],
		viteMetadata: { importedCss: new Set<string>(), importedAssets: new Set<string>() }, ...to
	});
	const entry = chunkOf(chunk, { imports: ['shared.js'], dynamicImports: ['late.js'] });
	const bundle = {
		[chunk]: entry, 'shared.js': chunkOf('shared.js', { viteMetadata: { importedCss: new Set(sheets), importedAssets: new Set(['shared.bin']) } }),
		'late.js': chunkOf('late.js', { viteMetadata: { importedCss: new Set(), importedAssets: new Set(['late.bin']) } }),
		...Object.fromEntries([...css, ...assets].map((source, n) => [[...sheets, 'shared.bin', 'late.bin'][n], { type: 'asset', source }]))
	} as unknown as Rolldown.OutputBundle;
	const getModuleInfo = (id: string) => {
		const found = modules[id];
		return found ? { code: found.code, importedIds: found.to ?? [], dynamicallyImportedIds: found.lazy ?? [] } as unknown as Rolldown.ModuleInfo : null;
	};
	return drawingCodes({ getModuleInfo }, bundle, [dir, '/installed' + dir])(entry as unknown as Rolldown.OutputChunk, sheets);
}

it('장면이 닿는 모듈의 코드나 자산이 달라지면 서명이 다르고, 닿지 않는 모듈과 묶은 파일의 이름은 상관없다', () => {
	const base = codeOf(modulesOf('/a'));
	expect(base).toMatch(/^[0-9a-f]{64}$/);
	for (const id of ['/a/scenes/card/scene.ts', '/a/scenes/card/note.ts', '/installed/a/color.js', '/packages/scale.js', '/installed/a/later.js']) {
		const modules = modulesOf('/a');
		const changed = { ...modules, [id]: { ...modules[id], code: '다른 코드' } };
		expect(codeOf(changed), id).not.toBe(base);
	}
	for (const assets of [['다른 그림', '글꼴'], ['그림', '다른 글꼴']]) expect(codeOf(modulesOf('/a'), { assets })).not.toBe(base);
	// 어느 청크가 자산을 쓰는지는 묶는 쪽이 정한다
	expect(codeOf(modulesOf('/a'), { assets: ['글꼴', '그림'] })).toBe(base);
	expect(codeOf({ ...modulesOf('/a'), '/packages/other.js': { code: '다른 코드' } })).toBe(base);
	expect(codeOf(modulesOf('/a'), { chunk: 'card-2.js' })).toBe(base);
	expect(codeOf(modulesOf('/b'), { dir: '/b' })).toBe(base);
	expect(withoutFolders('/a/content/x.ts /a/y.ts', ['/a', '/a/content'])).toBe('/x.ts /y.ts');
});

it('닿는 모듈과 그 코드가 같아도 한 모듈이라도 다른 차례로 부르거나 다른 모듈을 부르면 서명이 다르다', () => {
	const names = ['/packages/a.js', '/packages/b.js'];
	// 진입 모듈이 모두 부르므로 모듈에 닿는 차례는 늘 같다. 끝의 모듈이 무엇을 어떤 차례로 부르는지만 다르다
	const of = (links: Omit<Module, 'code'>) => codeOf({
		'/a/scenes/card/scene.ts': { code: 'scene', to: [...names, '/packages/last.js'] },
		'/packages/a.js': { code: 'a' }, '/packages/b.js': { code: 'b' }, '/packages/last.js': { code: 'last', ...links }
	});
	const seen = [[], ...names.map((name) => [name]), names, names.toReversed()].flatMap((ids) => [of({ to: ids }), of({ lazy: ids })]);
	// 부르는 것이 없으면 두 가지가 같다
	expect(new Set(seen).size).toBe(seen.length - 1);
});

it('CSS는 붙는 차례로 이은 글을 본다. 여러 파일로 나뉘는 자리와 파일 끝의 표는 상관없다', () => {
	const modules = modulesOf('/a');
	const base = codeOf(modules, { css: ['p{}b{}i{}\n'] });
	expect(codeOf(modules, { css: ['p{}\n', 'b{}i{}\n'] })).toBe(base);
	expect(codeOf(modules, { css: ['p{}b{}\n/*$vite$:1*/', 'i{}\n/*$vite$:1*/'] })).toBe(base);
	expect(codeOf(modules, { css: ['b{}i{}\n', 'p{}\n'] })).not.toBe(base);
	expect(codeOf(modules, { css: ['p{}b{}i{top:0}\n'] })).not.toBe(base);
	expect(codeOf(modules, { css: ['p{}b{}\n'] })).not.toBe(base);
});

async function folder() {
	const { dir, cleanup } = await tempDir('ph-drawing-code-');
	onTestFinished(cleanup);
	const put = async (path: string, text: string) => {
		await mkdir(dirname(join(dir, path)), { recursive: true });
		await writeFile(join(dir, path), text);
	};
	return { dir, put };
}

it('모듈의 위에 있는 package.json이 하나라도 달라지면 서명이 다르다. 설치한 패키지는 그 패키지의 것까지만 본다', async () => {
	const { dir, put } = await folder();
	const color = join(dir, 'node_modules/color/lib/index.js');
	const scene = dir + '/scenes/card/scene.ts';
	const code = () => codeOf({ [scene]: { code: 'scene', to: [color, '\0virtual'] }, [color]: { code: 'color' }, '\0virtual': { code: 'virtual' } }, { dir });
	await put('node_modules/color/lib/index.js', '');
	await put('scenes/card/scene.ts', '');
	const seen = new Set([code()]);
	for (const path of [
		'package.json', 'scenes/card/package.json', 'node_modules/color/package.json', 'node_modules/color/lib/package.json'
	]) {
		await put(path, '{}');
		expect(seen.has(code()), path).toBe(false);
		seen.add(code());
		await put(path, '{"sideEffects":false}');
		expect(seen.has(code()), path).toBe(false);
		seen.add(code());
	}
	const now = code();
	for (const path of ['node_modules/package.json', 'node_modules/other/package.json', 'scenes/other/package.json']) {
		await put(path, '{"sideEffects":false}');
		expect(code(), path).toBe(now);
	}
	// 글이 같아도 다른 폴더에 있으면 가리키는 파일이 다르다
	await rename(join(dir, 'scenes/card/package.json'), join(dir, 'scenes/package.json'));
	expect(seen.has(code())).toBe(false);
});

it('빌드마다 자리가 다른 폴더는 깊이가 달라도 서명이 같다', async () => {
	const { dir, put } = await folder();
	const codeAt = async (place: string) => {
		const at = join(dir, place);
		await put(place + '/scenes/card/package.json', '{"type":"module"}');
		await put(place + '/package.json', '{}');
		return codeOf({ [at + '/scenes/card/scene.ts']: { code: 'scene' } }, { dir: at });
	};
	expect(await codeAt('checks/candidate/sources')).toBe(await codeAt('sources'));
});

it('코드를 읽지 못한 모듈이 있으면 서명을 만들지 않는다', () => {
	expect(codeOf({ ...modulesOf('/a'), '/packages/late.js': { code: null } })).toBeNull();
});
