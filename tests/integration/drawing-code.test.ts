import type { Rolldown } from 'vite';
import { expect, it } from 'vitest';
import { drawingCode } from '../../src/slices/stage-build/drawing-code.server.ts';

type Module = { code: string | null; to?: string[]; lazy?: string[] };

const modulesOf = (dir: string): Record<string, Module> => ({
	[dir + '/scenes/card/scene.ts']: { code: `import "${dir}/scenes/card/note.ts"`, to: [dir + '/scenes/card/note.ts', '/packages/scale.js'] },
	[dir + '/scenes/card/note.ts']: { code: 'export const note = 1', lazy: ['/packages/late.js'] },
	'/packages/scale.js': { code: 'scale', to: [dir + '/scenes/card/note.ts'] },
	'/packages/late.js': { code: 'late' },
	'/packages/other.js': { code: 'other' }
});

function codeOf(modules: Record<string, Module>, { dir = '/a', css = 'p{}', chunk = 'card.js' } = {}): string | null {
	const entry = {
		type: 'chunk', fileName: chunk, facadeModuleId: dir + '/scenes/card/scene.ts', imports: ['shared.js'], dynamicImports: [],
		viteMetadata: { importedCss: new Set<string>(), importedAssets: new Set<string>() }
	} as unknown as Rolldown.OutputChunk;
	const shared = { type: 'chunk', fileName: 'shared.js', imports: [], dynamicImports: [], viteMetadata: { importedCss: new Set(['shared.css']) } };
	const bundle = { [chunk]: entry, 'shared.js': shared, 'shared.css': { type: 'asset', source: css } } as unknown as Rolldown.OutputBundle;
	const getModuleInfo = (id: string) => {
		const found = modules[id];
		return found ? { code: found.code, importedIds: found.to ?? [], dynamicallyImportedIds: found.lazy ?? [] } as unknown as Rolldown.ModuleInfo : null;
	};
	return drawingCode({ getModuleInfo }, bundle, entry, dir);
}

it('장면이 닿는 모듈의 코드나 CSS가 달라지면 서명이 다르고, 닿지 않는 모듈과 묶은 파일의 이름은 상관없다', () => {
	const base = codeOf(modulesOf('/a'));
	expect(base).toMatch(/^[0-9a-f]{64}$/);
	for (const id of ['/a/scenes/card/scene.ts', '/a/scenes/card/note.ts', '/packages/scale.js', '/packages/late.js']) {
		const modules = modulesOf('/a');
		const changed = { ...modules, [id]: { ...modules[id], code: '다른 코드' } };
		expect(codeOf(changed), id).not.toBe(base);
	}
	expect(codeOf(modulesOf('/a'), { css: 'p{color:red}' })).not.toBe(base);
	expect(codeOf({ ...modulesOf('/a'), '/packages/other.js': { code: '다른 코드' } })).toBe(base);
	expect(codeOf(modulesOf('/a'), { chunk: 'card-2.js' })).toBe(base);
	expect(codeOf(modulesOf('/b'), { dir: '/b' })).toBe(base);
});

it('코드를 읽지 못한 모듈이 있으면 서명을 만들지 않는다', () => {
	expect(codeOf({ ...modulesOf('/a'), '/packages/late.js': { code: null } })).toBeNull();
});
