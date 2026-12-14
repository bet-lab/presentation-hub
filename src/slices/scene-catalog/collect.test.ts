import { describe, expect, it } from 'vitest';
import {
	AmbiguousEntry,
	Catalog,
	CatalogRejected,
	ContentRoot,
	DuplicateSceneId,
	HubRoot,
	InvalidListing,
	ModuleEntry,
	NoPreview,
	PreviewFile,
	SvelteEntry
} from './catalog.model.ts';
import { parseListing, type RawFolder, type RawListing } from './catalog.wire.ts';
import { collect } from './collect.decide.ts';

const SVELTE = ['scene.ts', 'Scene.svelte'];
const MODULE = ['scene.ts', 'mount.ts'];

// 폴더 이름 하나와 그 안의 파일들로 훑은 결과 한 칸을 만든다
const folder = (name: string, files: string[] = SVELTE, base = '/roots/hub'): RawFolder => ({
	name,
	dir: `${base}/${name}`,
	files
});

const listing = (raw: Partial<RawListing>) => {
	const parsed = parseListing({ hub: [], content: [], ...raw });
	if (parsed instanceof InvalidListing) throw new Error('목록을 읽지 못했다');
	return parsed;
};

const catalogOf = (raw: Partial<RawListing>): Catalog => {
	const result = collect(listing(raw));
	if (!(result instanceof Catalog)) throw new Error('거절됐다');
	return result;
};

const rejectedOf = (raw: Partial<RawListing>): CatalogRejected => {
	const result = collect(listing(raw));
	if (!(result instanceof CatalogRejected)) throw new Error('받아들여졌다');
	return result;
};

const ids = (c: Catalog): string[] => c.scenes.map((s) => s.id.text);

describe('collect', () => {
	it('두 뿌리의 장면을 id 차례로 모은다', () => {
		const c = catalogOf({
			hub: [folder('title')],
			content: [folder('sample-card', SVELTE, '/roots/content'), folder('alpha', MODULE, '/roots/content')]
		});
		expect(ids(c)).toEqual(['alpha', 'sample-card', 'title']);
		const [alpha, sample, title] = c.scenes;
		expect(alpha?.root).toBeInstanceOf(ContentRoot);
		expect(alpha?.entry).toBeInstanceOf(ModuleEntry);
		expect(sample?.entry).toBeInstanceOf(SvelteEntry);
		expect(title?.root).toBeInstanceOf(HubRoot);
		expect(title?.dir.text).toBe('/roots/hub/title');
	});

	it('preview.json 이 있으면 PreviewFile, 없으면 NoPreview 다', () => {
		const c = catalogOf({ hub: [folder('with', [...SVELTE, 'preview.json']), folder('without')] });
		const [withIt, without] = c.scenes;
		expect(withIt?.id.text).toBe('with');
		expect(withIt?.preview).toBeInstanceOf(PreviewFile);
		if (withIt?.preview instanceof PreviewFile) expect(withIt.preview.path.text).toBe('/roots/hub/with/preview.json');
		expect(without?.preview).toBeInstanceOf(NoPreview);
	});

	it('scene.ts 만 있는 폴더는 건너뛴다', () => {
		expect(ids(catalogOf({ hub: [folder('only-def', ['scene.ts']), folder('ok')] }))).toEqual(['ok']);
	});

	it('scene.ts 가 없는 폴더는 건너뛴다', () => {
		expect(ids(catalogOf({ hub: [folder('no-def', ['Scene.svelte']), folder('ok')] }))).toEqual(['ok']);
	});

	it('.DS_Store, _draft, node_modules 는 건너뛴다', () => {
		const c = catalogOf({
			hub: [folder('.DS_Store'), folder('_draft'), folder('node_modules'), folder('.git'), folder('ok')]
		});
		expect(ids(c)).toEqual(['ok']);
	});

	it('이름 규칙에 맞지 않는 폴더는 건너뛴다', () => {
		const c = catalogOf({ hub: [folder('Title'), folder('two col'), folder('제목'), folder('a--b--c'), folder('ok')] });
		expect(ids(c)).toEqual(['ok']);
	});

	it('변형 이름(--)은 장면 id 로 받는다', () => {
		expect(ids(catalogOf({ hub: [folder('panning-board--dense')] }))).toEqual(['panning-board--dense']);
	});

	it('두 뿌리에 같은 id 가 있으면 DuplicateSceneId 를 돌려준다', () => {
		const r = rejectedOf({ hub: [folder('title')], content: [folder('title', SVELTE, '/roots/content')] });
		expect(r.rejections).toHaveLength(1);
		const [dup] = r.rejections;
		expect(dup).toBeInstanceOf(DuplicateSceneId);
		if (dup instanceof DuplicateSceneId) {
			expect(dup.id.text).toBe('title');
			expect(dup.first.text).toBe('/roots/hub/title');
			expect(dup.second.text).toBe('/roots/content/title');
		}
	});

	it('Scene.svelte 와 mount.ts 가 함께 있으면 AmbiguousEntry 를 돌려준다', () => {
		const r = rejectedOf({ hub: [folder('both', [...SVELTE, 'mount.ts'])] });
		expect(r.rejections).toHaveLength(1);
		const [bad] = r.rejections;
		expect(bad).toBeInstanceOf(AmbiguousEntry);
		if (bad instanceof AmbiguousEntry) expect(bad.id.text).toBe('both');
	});

	it('거절이 여럿이면 모두 돌려준다', () => {
		const r = rejectedOf({
			hub: [folder('title'), folder('both', [...SVELTE, 'mount.ts']), folder('ok')],
			content: [folder('title', SVELTE, '/roots/content'), folder('ok', MODULE, '/roots/content')]
		});
		expect(r.rejections.filter((x) => x instanceof AmbiguousEntry)).toHaveLength(1);
		expect(r.rejections.filter((x) => x instanceof DuplicateSceneId)).toHaveLength(2);
	});

	it('뿌리가 비어 있으면 빈 목록이다', () => {
		expect(catalogOf({}).scenes).toEqual([]);
	});
});
