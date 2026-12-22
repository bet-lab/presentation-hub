/** 원본 파일 형식을 흉내 낸 별도 두 폴더와 로컬 HTTP만 쓴다. 준비한 결과는 실제 허브의 독자로 다시 읽는다. */
import { once } from 'node:events';
import { mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { readLibrary, type LibraryFile } from '../../src/apps/library.server.ts';
import { gitText } from '../../src/platform/git.server.ts';
import {
	ENCODING, prepareReferenceMedia, verifyReferenceMedia, type ReferenceMediaInput
} from '../../src/slices/media/index.server.ts';
import { planReferenceImport, type ReferenceImportOptions } from '../../src/slices/references/import.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { quietLog, tempDir } from '../helpers/build.ts';
import { clip, sha256 } from '../helpers/media-add.ts';

/** 합성 원본 안의 상대 경로에만 시험 입력을 만든다. */
async function put(root: string, path: string, data: string | Uint8Array) {
	const file = join(root, path);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, data);
}

/** 파일의 추가·삭제와 원문 변경을 함께 잡는다. */
async function inventory(root: string) {
	const paths = await readdir(root, { recursive: true });
	return Promise.all(paths.sort().map(async (path) => {
		const file = join(root, path);
		return [path, (await stat(file)).isFile() ? sha256(await readFile(file)) : 'directory'];
	}));
}

/** 수집과 동일한 스키마로 다시 읽는다. 잘못된 묶음을 빈 목록으로 바꾸지 않는다. */
function library(files: LibraryFile[]) {
	const result = readLibrary(files);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

/** 고정 판의 일부만 교체해 다시 가져오는 경우를 재현한다. */
function overlay(files: LibraryFile[], updates: { path: string; text: string }[]) {
	const prior = new Map(files.map((file) => [file.path, file]));
	for (const { path, text } of updates) prior.set(path, { path, bytes: Buffer.from(text) });
	return [...prior.values()];
}

const about = [['독자', '학생'], ['첫 5초', '색이 보인다'], ['와우', '빛이 흐른다']];
const sets = [
	{ id: 'sky', kind: 'site', name: '하늘', about, sections: [{ id: 'one', name: '먼저' }, { id: 'two', name: '나중' }] },
	{ id: 'move', kind: 'effect', name: '움직임' }
];
const site = {
	kind: 'site', slug: 'glow', name: '빛', url: 'https://example.org/light', source: 'walk',
	tags: { projects: ['north'], set: 'sky', section: 'two' }, notes: { 바탕: '밝음', 밀도: '낮음' },
	fonts: ['Sans'], palette: ['#abcdef'], aside: '아침',
	media: { dir: 'art', poster: 'one.png', stills: [{ file: 'one.png' }, { file: 'two.png', caption: '낮' }] }
};
const effect = {
	kind: 'effect', slug: 'rain', name: '비', url: 'https://example.org/rain', source: 'walk',
	n: 1, title: '물결', what: '번진다', use: '도입', tags: { projects: ['south'], set: 'move' },
	media: { dir: 'art', poster: 'one.png', clip: 'rain.mp4' }
};

/** 새 작업 사본의 기기 매체 준비·검증 포트를 그대로 연결한다. */
async function fixture(base: string) {
	const repo = join(base, 'source');
	const state = join(base, 'boards');
	const app = join(repo, 'spikes/landing-directions');
	const source = join(app, 'src/lib/library');
	const root = join(base, 'target');
	await mkdir(state);
	await mkdir(root);
	await gitText(root, ['init', '-b', 'experiment']);
	await put(source, 'sets.ts', 'export const sets: RefSet[] = ' + JSON.stringify(sets));
	await put(source, 'sources.ts', "export const sources = [{id:'walk',date:'2026-12-01',session:'외출',what:'빛'}]");
	await put(source, 'index.ts', `
		import type { RefItem } from './types.js'
		import { items as entries } from './items/pages.js'
		import { registry } from '#lib/hub/registry.js'
		export const library: RefItem[] = [...entries]
		const projects = new Set(registry.flatMap(group => group.projects))
	`);
	const write = (items: unknown[]) => put(source, 'items/pages.ts', 'export const items = ' + JSON.stringify(items));
	await write([site]);
	const image = (background: string) => sharp({ create: { width: 16, height: 12, channels: 3, background } }).png().toBuffer();
	const first = await image('red');
	const second = await image('blue');
	await put(app, 'static/art/one.png', first);
	await put(app, 'static/art/two.png', second);
	const files = overlay([], [{
		path: 'library/reasons.json', text: JSON.stringify({ v: 1, like: ['빛'], dislike: ['간격'] })
	}]);
	const prepare = (inputs: readonly ReferenceMediaInput[]) => prepareReferenceMedia(
		{ contentDir: root, hubRoot: base, inputs, encoding: ENCODING }, { readCheckout, report: quietLog }
	);
	const plan = (options: Partial<ReferenceImportOptions> = {}, before = files) =>
		planReferenceImport({ repo, state, ...options }, library(before), prepare);
	return { repo, app, root, source, state, first, second, plan, write, files };
}

it('배치와 동명이인의 판정을 나누고 로컬·URL 매체를 검증한 뒤 판정을 지워도 재수집으로 되살리지 않는다', async ({ onTestFinished }) => {
	const temp = await tempDir('ph-import-');
	onTestFinished(temp.cleanup);
	const f = await fixture(temp.dir);
	const movie = await clip(temp.dir, ['blue']);
	await put(f.app, 'static/art/rain.mp4', movie);
	let compressed = false;
	const server = createServer((req, res) => {
		if (req.url === '/images/image.png') res.writeHead(302, { location: '/picture' }).end();
		else if (req.url === '/picture') {
			if (compressed) res.setHeader('content-encoding', 'gzip');
			res.writeHead(200, { 'content-type': 'image/png' }).end(compressed ? gzipSync(f.second) : f.second);
		} else res.writeHead(404).end();
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	onTestFinished(() => { server.close(); });
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('로컬 서버가 없습니다.');
	const localOrigin = 'http://127.0.0.1:' + address.port;
	const placed = {
		...effect, also: [{
			project: 'north', set: 'sky', section: 'one', notes: { 흐름: '저녁' },
			media: { dir: localOrigin + '/images', poster: 'image.png' }
		}]
	};
	const other = { ...site, tags: { ...site.tags, projects: ['west'] } };
	const entries = [site, placed, other, { kind: 'idea', url: '/own', media: { dir: 'absent' } }];
	await f.write(entries);
	const board = (rev: number, items: unknown) => JSON.stringify({ v: 1, rev, items, requests: [], taste: {} });
	await put(f.state, 'sites/north/board.json', JSON.stringify({ moved: 'revs/' }));
	await put(f.state, 'sites/north/revs/9.json', board(9, { 'ref-glow': { like: -1 } }));
	await put(f.state, 'sites/north/revs/10.json', board(10, {
		'ref-glow': { like: 1, reasons: ['빛', '새 단어'], note: '따뜻함' }, 'ref-rain': { like: -1, reasons: ['간격'] }
	}));
	await put(f.state, 'sites/south/board.json', board(3, { 'fx-rain': { like: 1, note: '반짝임' } }));
	const before = await inventory(f.repo);
	const stateBefore = await inventory(f.state);
	await expect(f.plan({ item: 'glow' })).rejects.toThrow(/겹칩니다/);
	await expect(f.plan({ set: 'north/sky' })).rejects.toThrow(/공개 네트워크/);
	const first = await f.plan({ localOrigin });
	await verifyReferenceMedia(f.root, first.media, readCheckout);
	const saved = overlay(f.files, first.files);
	const original = library(saved);
	expect(original.items).toHaveLength(4);
	expect(original.sets).toHaveLength(3);
	expect(first.files.every((file) => !file.replace && !file.text.includes(temp.dir) && !file.text.includes(localOrigin))).toBe(true);
	const ref = (bytes: Buffer) => 'media:' + sha256(bytes);
	expect(first.media.added.map((m) => m.ref).sort()).toEqual([ref(f.first), ref(f.second), ref(movie)].sort());
	const sky = original.sets.find((s) => s.created.how.includes('north/sky'));
	const [rain, glow] = sky?.members ?? [];
	expect(sky?.about).toEqual(about);
	const north = original.items.find((i) => i.id === glow.item);
	expect(north).toMatchObject({
		kind: 'site', title: '빛', url: site.url, marks: { like: true, reasons: ['빛'], note: '따뜻함\n새 단어' },
		detail: { captures: [ref(f.first), ref(f.second)], colors: site.palette, fonts: site.fonts }
	});
	expect(north?.collected.how).toContain('north/ref-glow');
	expect(north?.notes).toMatch(/밝음[\s\S]*낮음[\s\S]*아침[\s\S]*낮/);
	expect(original.items.find((i) => i.id === rain.item)).toMatchObject({
		kind: 'site', marks: { like: false, reasons: ['간격'] }, media: [ref(f.second)], notes: '흐름 · 저녁',
		rights: { note: expect.stringContaining('외부 서버') }, collected: { how: expect.stringContaining('south/fx-rain') }
	});
	expect(original.items.find((i) => i.kind === 'effect')).toMatchObject({
		marks: { like: true, note: '반짝임' }, detail: { recording: ref(movie), action: '번진다', use: '도입' }
	});
	expect(original.items.find((i) => i.tags.includes('west'))?.marks).toBeUndefined();
	expect(await inventory(f.repo)).toEqual(before);
	expect(await inventory(f.state)).toEqual(stateBefore);
	// 같은 그림이 압축 전송돼도 매체 해시와 항목 원문은 그대로다.
	compressed = true;
	expect((await f.plan({ localOrigin }, saved)).files).toEqual(first.files.map((file) => ({ ...file, replace: true })));

	const edited = overlay(saved, original.items.map((item) => {
		const value = { ...item, favorite: true };
		if (item.id === glow.item) delete value.marks;
		if (item.id === rain.item) value.marks = { like: null, note: '내 기록' };
		return { path: 'library/items/' + item.id + '.json', text: JSON.stringify(value) };
	}));
	await f.write([{ ...site, name: '새 빛', notes: { 색: '변경' }, url: 'https://example.org/new', media: { dir: 'art', poster: 'two.png' } }, ...entries.slice(1)]);
	const again = await f.plan({ set: 'north/sky', item: 'glow' }, edited);
	const updated = library(overlay(edited, again.files));
	expect(again.files).toHaveLength(2);
	expect(updated.items).toHaveLength(4);
	expect(updated.sets).toEqual(original.sets);
	expect(updated.items.find((i) => i.id === glow.item)).toMatchObject({
		title: '새 빛', url: 'https://example.org/new', notes: '색 · 변경\n아침', favorite: true,
		media: [ref(f.second)], collected: north?.collected, detail: { colors: site.palette, fonts: site.fonts }
	});
	expect(updated.items.find((i) => i.id === glow.item)).not.toHaveProperty('marks');
	const kept = await f.plan({ item: 'north/ref-rain', localOrigin }, edited);
	expect(library(overlay(edited, kept.files)).items.find((i) => i.id === rain.item)).toMatchObject({
		favorite: true, marks: { like: null, note: '내 기록' }
	});
	expect(await inventory(f.state)).toEqual(stateBefore);
	expect(await readdir(f.root)).toEqual(['.git']);
});

it('부분 가져오기는 고른 한 자리를 원본 순서에 넣고, 묶음 전체만 원본 구성으로 교체한다', async ({ onTestFinished }) => {
	const temp = await tempDir('ph-import-members-');
	onTestFinished(temp.cleanup);
	const f = await fixture(temp.dir);
	const early = { ...site, slug: 'early', tags: { ...site.tags, section: 'one' } };
	const late = { ...site, slug: 'late' };
	await f.write([early, site, late]);
	const initial = overlay(f.files, (await f.plan()).files);
	const [set] = library(initial).sets;
	const path = 'library/sets/' + set.id + '.json';
	const [first, middle, last] = set.members;
	const one = overlay(f.files, (await f.plan({ item: 'late' })).files);
	expect(library(one).sets[0].members).toEqual([last]);
	const others = [first, { ...last, note: '전' }, { ...first, note: '중간' }, { ...last, note: '후' }];
	const edited = overlay(initial, [{ path, text: JSON.stringify({ ...set, members: others }) }]);
	const select = { item: 'north/ref-glow' };
	const inserted = overlay(edited, (await f.plan(select, edited)).files);
	expect(library(inserted).sets[0].members).toEqual([first, middle, ...others.slice(1)]);

	await f.write([{ ...site, tags: early.tags }, early, late]);
	const changed = await f.plan(select, inserted);
	const moved = overlay(inserted, changed.files);
	const updated = { item: middle.item, note: '먼저' };
	expect(library(moved).sets[0].members).toEqual([updated, ...others]);
	expect((await f.plan(select, moved)).files).toEqual(changed.files);
	const full = overlay(moved, (await f.plan({ set: 'sky' }, moved)).files);
	expect(library(full).sets[0].members).toEqual([updated, first, last]);

	// 원본에서 빠진 항목의 두 자리도 남기고, 앞선 항목의 첫 자리만 순서 비교에 쓴다.
	await f.write([early, site]);
	const restored = overlay(moved, (await f.plan(select, moved)).files);
	expect(library(restored).sets).toEqual(library(inserted).sets);
	const foreign = { ...set, created: { ...set.created, how: '다른 곳' }, members: others };
	await expect(f.plan(select, overlay(edited, [{ path, text: JSON.stringify(foreign) }]))).rejects.toThrow(/다른 묶음/);
});

it('실행 없이 중첩된 가져오기, 배열 조립, 표지 번호, 제목 정렬을 읽으며 미등록 파일은 읽지 않는다', async ({ onTestFinished }) => {
	const temp = await tempDir('ph-import-expressions-');
	onTestFinished(temp.cleanup);
	const f = await fixture(temp.dir);
	await put(f.source, 'items/unused.ts', 'throw new Error()');
	await put(f.source, 'items/frames.ts', `
		const media = (slug: string, count: number, picture = 0) => ({
			dir: 'art', poster: String(picture).padStart(2,'0') + '.png',
			stills: Array.from({length: count}, (_, i) => {
				const k = String(i).padStart(2,'0')
				return {file: \`\${k}.png\`,thumb: \`small/\${k}.png\`}
			})
		})
		const seen = (list: Seen[]) => list
		const site = (set: string, row: Seen) => {
			const { section, count, picture, ...rest } = row
			return { kind:'site',source:'walk',tags:{projects:['north'],set,section},media:media(row.slug,count,picture),...rest }
		}
		export const first = seen([
			{slug:'late',name:'뒤',section:'two',url:'https://example.org',notes:{},count:2,picture:1},
			{slug:'early',name:'앞',section:'one',url:'https://example.org',notes:{},count:1}
		]).map(row => site('sky', row))
	`);
	await put(f.app, 'static/art/00.png', f.first);
	await put(f.app, 'static/art/01.png', f.second);
	await put(f.source, 'items/pages.ts', `
		import * as collection from './frames.js'
		import { sets } from '../sets.js'
		throw new Error('목록 코드를 실행해서는 안 됩니다.')
		const codes = {late:'B2',early:'B1'}
		function numberRows(prefix: string, rows: SiteRef[]) {
			const headings = sets.find(s => s.id === rows[0]?.tags.set)?.sections?.map(s => s.id) ?? []
			return rows.map((row, n) => ({ row, n, order: Math.max(0,headings.indexOf(row.tags.section ?? '')) }))
				.sort((a,b) => a.order-b.order || a.n-b.n)
				.map(({row}) => {
					const code = codes[row.slug]
					if (!code?.startsWith(prefix)) throw new Error()
					return {...row,code}
				})
		}
		export const items = [...numberRows('B', [...collection.first])]
	`);
	const result = await f.plan({ repo: f.app });
	const after = library(overlay(f.files, result.files));
	expect(after.sets[0].members.map((m) => after.items.find((i) => i.id === m.item)?.title)).toEqual(['앞', '뒤']);
	expect(after.items.find((i) => i.title === '뒤')).toMatchObject({
		notes: 'B2', media: ['media:' + sha256(f.second), 'media:' + sha256(f.first)]
	});
});

it('중간 실패·링크·경로 이탈·판정의 불일치는 저장 계획을 만들지 않고 입력을 보존한다', async ({ onTestFinished }) => {
	const temp = await tempDir('ph-import-stop-');
	onTestFinished(temp.cleanup);
	const f = await fixture(temp.dir);
	const input = await inventory(f.repo);
	await expect(planReferenceImport({ repo: f.repo, state: f.state }, library(f.files), async () => {
		throw new Error('기기 매체 준비 중단');
	})).rejects.toThrow(/준비 중단/);
	expect(await inventory(f.repo)).toEqual(input);
	await put(f.source, 'items/pages.ts', "export const items = process.exit(1)");
	await expect(f.plan()).rejects.toThrow(/지원하지 않는/);
	await put(f.source, 'items/pages.ts', "import {items as x} from '../../outside.js'; export const items = x");
	await expect(f.plan()).rejects.toThrow(/지원하지 않는/);
	await symlink(join(f.app, 'static/art/one.png'), join(f.app, 'static/art/link.png'));
	await f.write([{ ...site, media: { dir: 'art', poster: 'link.png' } }]);
	await expect(f.plan()).rejects.toThrow(/링크/);
	for (const dir of ['../static/art', '/art', 'art/..']) {
		await f.write([{ ...site, media: { dir, poster: 'one.png' } }]);
		await expect(f.plan()).rejects.toThrow(/상대 경로/);
	}
	await f.write([{ ...site, media: { dir: 'art', poster: '../link.png' } }]);
	await expect(f.plan()).rejects.toThrow(/상대 경로/);
	await symlink(join(f.app, 'static/art'), join(f.app, 'static/link'));
	await f.write([{ ...site, media: { dir: 'link', poster: 'one.png' } }]);
	await expect(f.plan()).rejects.toThrow(/링크/);
	await f.write([site]);
	await put(f.state, 'sites/north/revs/2.json', '{"v":1,"rev":1,"rev":2,"items":{}}');
	await expect(f.plan()).rejects.toThrow(/JSON/);
	await put(f.state, 'sites/north/revs/2.json', '{"v":1,"rev":1,"items":{}}');
	await expect(f.plan()).rejects.toThrow(/판 번호/);
	await put(f.state, 'sites/north/board.json', '{"v":1,"rev":2,"items":{}}');
	await expect(f.plan()).rejects.toThrow(/판 기록/);
	expect(await readdir(f.root)).toEqual(['.git']);
});

it('프로젝트 분리 전의 판정은 원본이 지정한 한 프로젝트만 읽고 이동 표시나 판 기록을 쓰지 않는다', async ({ onTestFinished }) => {
	const temp = await tempDir('ph-import-old-');
	onTestFinished(temp.cleanup);
	const f = await fixture(temp.dir);
	await put(f.app, 'serve/board-api.mjs', "const LEGACY_KEY = 'sites/north'; throw new Error();");
	await f.write([{ ...site, tags: { ...site.tags, projects: ['north', 'south'] } }]);
	await put(f.state, 'board.json', JSON.stringify({ v: 1, rev: 2, items: { 'ref-glow': { like: -1, note: '이전' } } }));
	const before = await inventory(f.state);
	const first = await f.plan();
	const after = library(overlay(f.files, first.files));
	expect(after.items.find((i) => i.tags.includes('north'))?.marks).toEqual({ like: false, note: '이전' });
	expect(after.items.find((i) => i.tags.includes('south'))?.marks).toBeUndefined();
	expect(await inventory(f.state)).toEqual(before);
});

it('주소 폴더식과 같은 번호 간격 계산, 기본 인자와 선택적 자막, 도우미의 나머지 인자를 읽는다', async ({ onTestFinished }) => {
	const temp = await tempDir('ph-import-sampling-');
	onTestFinished(temp.cleanup);
	const f = await fixture(temp.dir);
	await put(f.source, 'items/pages.ts', `
		const root = 'a'
		function sampled(n, limit = 3) {
			if (n <= limit) return Array.from({length:n},(_,i) => i)
			return Array.from({length:limit},(_,i) => Math.round((i * (n-1)) / (limit-1)))
		}
		const files = (folder, n, captions?, still = true) => ({
			dir: root + folder, clip: still ? undefined : 'clip.mp4', poster:'one.png',
			stills: sampled(n).map((i) => ({file:\`p\${i}.png\`,caption:captions?.[i]}))
		})
		const tags = (...labels) => ({projects:['north'],set:'sky',section:'one',
			usedIn:labels.flatMap(label => [\`north/\${label}\`])})
		export const items = [{kind:'site',slug:'story',name:'별',source:'walk',url:'https://example.org',
			notes:{},tags:tags('a','b'),media:files('rt',8,['하나','','','','중간'])}]
	`);
	for (const i of [0, 4, 7]) await put(f.app, 'static/art/p' + i + '.png', i === 0 ? f.first : f.second);
	const result = await f.plan();
	expect(library(overlay(f.files, result.files)).items[0]).toMatchObject({
		notes: '하나\n중간', detail: { captures: ['media:' + sha256(f.first), 'media:' + sha256(f.second)] }
	});
});
