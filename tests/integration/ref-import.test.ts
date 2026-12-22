/** 외부 입력 대신 이 시험에서 만든 목록·상태·그림을 두 번 읽고 같은 사본을 반영한다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { readLibraryAt } from '../../src/apps/library.server.ts';
import { HUB, listFiles } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { collectedIds, item, referenceFixture } from '../helpers/reference-commands.ts';

const about = [['독자', '학생'], ['첫 5초', '빛'], ['와우', '색']];
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** 원본 둘에서 파일을 고치거나 더하고 지운 경우를 모두 찾는다. */
async function contents(dir: string) {
	return Promise.all((await listFiles(dir)).map(async (path) => [path, digest(await readFile(join(dir, path)))]));
}

/** 이름순과 다른 원래 순서, 다른 묶음에 속한 항목, 이전 판과 현재 판의 서로 다른 판정이다. */
async function inputs(dir: string) {
	const repo = join(dir, 'web repo');
	const state = join(dir, 'web state');
	const app = join(repo, 'spikes/landing-directions');
	const lib = join(app, 'src/lib/library');
	const images = join(app, 'static/sky');
	const revisions = join(state, 'sites/demo/revs');
	for (const path of [join(lib, 'items'), images, revisions]) await mkdir(path, { recursive: true });
	await writeFile(join(lib, 'index.ts'), "import {items as one} from './items/one.js'; export const library: RefItem[] = [...one]");
	const sets = [{ id: 'sky', kind: 'site', name: '하늘', about }, { id: 'land', kind: 'site', name: '땅', about }];
	await writeFile(join(lib, 'sets.ts'), 'export const sets = ' + JSON.stringify(sets));
	await writeFile(join(lib, 'sources.ts'), "export const sources = [{id:'trip',date:'2026-01-01',session:'여행',what:'기록'}]");
	const board = { v: 1, rev: 10, items: {
		'ref-sun': { like: 1, reasons: ['빛', '여백'], note: '산뜻함' },
		'ref-cloud': { like: -1, reasons: [], note: '어두움' }
	}, requests: [], taste: {} };
	await writeFile(join(revisions, '9.json'), JSON.stringify({ ...board, rev: 9, items: {} }));
	await writeFile(join(revisions, '10.json'), JSON.stringify(board));
	/** 바뀐 판은 원본 쪽에서만 새로 만든다. */
	async function update(next: boolean) {
		const site = (slug: string, name: string, set = 'sky') => ({
			kind: 'site', slug, name, source: 'trip', tags: { projects: ['demo'], set },
			url: 'https://example.org/' + slug + (next ? '/new' : ''), notes: { 빛: next ? '노을' : '한낮' },
			palette: ['#fed123'], fonts: ['Sans'],
			media: { dir: 'sky', poster: slug + '.png' }
		});
		const entries = [site('sun', next ? '지는 해' : '해'), site('cloud', '구름'), site('hill', '언덕', 'land')];
		await writeFile(join(lib, 'items/one.ts'), 'export const items = ' + JSON.stringify(entries));
		const bytes = await sharp({ create: { width: 96, height: 48, channels: 3, background: next ? '#e16843' : '#fed123' } }).png().toBuffer();
		await writeFile(join(images, 'sun.png'), bytes);
		await writeFile(join(images, 'cloud.png'), await sharp(bytes).negate().png().toBuffer());
		return bytes;
	}
	return { repo, state, update, snapshot: () => Promise.all([contents(repo), contents(state)]) };
}

async function library(root: string) {
	const result = await readLibraryAt(root);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

it('묶음과 항목을 골라 가져오고 다시 읽어도 원본과 이곳에서 고치거나 지운 판정은 보존한다', { timeout: 120_000 }, async () => {
	const { dir, root, live, object, command, hubCli, land } = await referenceFixture();
	const { repo, state, update, snapshot } = await inputs(dir);
	const initial = await update(false);
	const original = await snapshot();
	const reasons = { v: 1, like: ['빛'], dislike: [] };
	await mkdir(join(root, 'library'), { recursive: true });
	await writeFile(join(root, 'library/reasons.json'), JSON.stringify(reasons));
	await hubCli(root, 'save');
	const args = ['--repo', relative(root, repo), '--state', relative(root, state), '--set', 'sky'];
	await command(1, 'import', ...args, '--checkout', live);
	await command(1, 'import', ...args, '--resume');
	expect(await command(1, 'import', '--resume')).toContain('이어 갈 수집 기록이 없습니다');
	await command(1, 'import', ...args, '--item', 'hill');
	const ids = collectedIds(await command(0, 'import', ...args));
	expect(await snapshot()).toEqual(original);
	const first = await library(root);
	expect(first.items).toHaveLength(2);
	expect(first.sets).toHaveLength(1);
	expect(first.reasons).toEqual(reasons);
	const sun = first.items.find((entry) => entry.title === '해');
	const cloud = first.items.find((entry) => entry.title === '구름');
	if (!sun || !cloud) throw new Error('고른 묶음의 두 사이트를 찾을 수 없다.');
	expect(ids.sort()).toEqual([sun.id, cloud.id].sort());
	expect(first.sets[0]).toMatchObject({
		name: '하늘', about, members: [{ item: sun.id }, { item: cloud.id }],
		created: { how: expect.stringContaining('웹페이지 제작 허브 demo/sky') }
	});
	expect(sun.collected.how).toContain('웹페이지 제작 허브 demo/ref-sun · 해');
	expect(sun).toMatchObject({
		url: 'https://example.org/sun', notes: expect.stringContaining('한낮'), media: ['media:' + digest(initial)],
		detail: { colors: ['#fed123'], fonts: ['Sans'], captures: ['media:' + digest(initial)] },
		marks: { like: true, reasons: ['빛'], note: expect.stringContaining('산뜻함') }
	});
	expect(sun.marks?.note).toContain('여백');
	expect(cloud.marks).toMatchObject({ like: false, note: '어두움' });
	expect(await readFile(object(sun.media[0]))).toEqual(initial);

	const file = (id: string) => join(root, 'library/items', id + '.json');
	const marks = { like: true, note: '여기서 다시 본 구름' };
	await writeFile(file(sun.id), JSON.stringify({ ...sun, marks: undefined }));
	await writeFile(file(cloud.id), JSON.stringify({ ...cloud, favorite: true, marks }));
	await hubCli(root, 'save');
	const revised = await update(true);
	const next = await snapshot();
	const again = await command(0, 'import', ...args, '--checkout', root);
	expect(collectedIds(again).sort()).toEqual(ids);
	expect(await snapshot()).toEqual(next);
	const second = await library(root);
	expect(second.items).toHaveLength(2);
	expect(second.sets).toEqual(first.sets);
	expect(second.reasons).toEqual(reasons);
	const changed = await item(root, sun.id);
	expect(changed).toMatchObject({
		title: '지는 해', collected: sun.collected, url: 'https://example.org/sun/new',
		detail: { colors: ['#fed123'], fonts: ['Sans'], captures: ['media:' + digest(revised)] },
		notes: expect.stringContaining('노을'), media: ['media:' + digest(revised)]
	});
	expect(changed.marks).toBeUndefined();
	expect(await item(root, cloud.id)).toMatchObject({ marks, favorite: true, url: 'https://example.org/cloud/new' });
	expect(await readFile(object(changed.media[0]))).toEqual(revised);
	expect(await readFile(object(sun.media[0]))).toEqual(initial);

	const other = await readFile(file(cloud.id));
	await update(false);
	const last = await snapshot();
	expect(collectedIds(await command(0, 'import', ...args, '--item', '해'))).toEqual([sun.id]);
	expect(await readFile(file(cloud.id))).toEqual(other);
	expect((await item(root, sun.id)).marks).toBeUndefined();
	expect((await library(root)).sets).toEqual(first.sets);
	expect(await snapshot()).toEqual(last);
	await land();
});

it('한 항목만 다시 가져오면 중복 자리와 덱 조각의 메모·순서를 지키고 재시도는 커밋을 만들지 않는다', { timeout: 120_000 }, async () => {
	const { dir, root, trial, command, hubCli } = await referenceFixture();
	const { repo, state, update } = await inputs(dir);
	const image = 'media:' + digest(await update(false));
	const args = ['--repo', repo, '--state', state, '--set', 'sky'];
	await command(0, 'import', ...args);
	const [set] = (await library(root)).sets;
	const [sun, cloud] = set.members;
	const deck = {
		v: 1, id: 'deck-sky', kind: 'deck', title: '쪽 비교', tags: [], media: [image],
		collected: { at: set.created.at, how: '쪽별 비교' }, rights: { note: '직접 만듦' },
		detail: { pages: [{ image }, { image }] }
	};
	await writeFile(join(root, 'library/items/deck-sky.json'), JSON.stringify(deck));
	const members = [
		sun, { item: deck.id, piece: 'page-2', note: '둘째 쪽' }, { ...cloud, note: '첫 비교' },
		{ item: deck.id, piece: 'page-1', note: '첫째 쪽' }, { ...cloud, note: '다음 비교' }
	];
	const file = join(root, 'library/sets', set.id + '.json');
	await writeFile(file, JSON.stringify({ ...set, members }));
	await hubCli(root, 'save');
	await update(true);
	for (const slug of ['sun', 'cloud']) {
		const selection = [...args, '--item', slug];
		await command(0, 'import', ...selection);
		expect((await library(root)).sets[0].members).toEqual(members);
		expect((await item(root, slug === 'sun' ? sun.item : cloud.item)).url).toBe('https://example.org/' + slug + '/new');
		const head = (await trial('rev-parse', 'HEAD')).trim();
		const bytes = await readFile(file);
		// command는 성공 시 새 커밋을 요구하므로 변경이 없는 재시도는 명령을 직접 실행한다.
		const retry = await run('pnpm', ['--dir', HUB, 'ref:import', ...selection], root);
		expect(retry.code, retry.output).toBe(0);
		expect(retry.output).toContain('HEAD ' + head);
		expect((await trial('rev-parse', 'HEAD')).trim()).toBe(head);
		expect(await trial('status', '--porcelain')).toBe('');
		expect(await readFile(file)).toEqual(bytes);
	}
});
