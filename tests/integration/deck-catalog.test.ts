// deck-catalog 가 내용 폴더의 덱 파일을 읽는다. 계약 시험의 덱 모음(tests/contract/decks/)을 리포 밖 임시 내용 폴더의
// decks/<id>/deck.json 으로 옮겨 openDeckWithTakes(구간의 버전까지)·openDeck·listDecks 로 열고, formatDeck 이 받은 파일을 바이트까지 같게 다시 쓰는지 본다.
// 파일 없이 볼 수 있는 경우는 슬라이스 안의 단위 시험(src/slices/deck-editing/*.test.ts)이 본다.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDeck } from '../../src/slices/deck-editing/index.server.ts';
import { lacksDeck, listDecks, openDeck, openDeckWithTakes } from '../../src/apps/decks.server.ts';
import type { DeckIssueJson, SceneMetaListJson } from '../../src/slices/deck-catalog/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { REJECT_PATHS } from '../helpers/refused-decks.ts';

const DECKS = fileURLToPath(new URL('../contract/decks/', import.meta.url));

/** 모음의 파일 이름(.json 을 뗀 것)과 바이트. 이름 차례다 */
const collection = async (dir: 'accept' | 'reject'): Promise<{ name: string; text: string }[]> => {
	const names = (await readdir(join(DECKS, dir))).filter((n) => n.endsWith('.json')).sort();
	return Promise.all(names.map(async (n) => ({ name: n.slice(0, -'.json'.length), text: await readFile(join(DECKS, dir, n), 'utf8') })));
};

/** reject/<규칙>--<설명> 의 덱을 둘 폴더 이름. 덱 id 에는 -- 가 없으므로 - 하나로 잇는다 */
const folderOf = (name: string): string => name.replace('--', '-');

const issueRules = (issues: DeckIssueJson[]): string[] => [...new Set(issues.map((i) => i.rule))];

/** 열리지만 경고가 붙는 덱과 그 규칙 */
const WARNED: Record<string, string[]> = {
	'unknown-scene': ['unknown-scene'],
	'takes-pinned-scene': ['unknown-scene', 'take-fields-differ'],
	'overlay-warnings': ['adjust-field-missing', 'part-canvas-differs', 'part-adjust-differs']
};

let scenes: SceneMetaListJson;
let root: { dir: string; cleanup(): Promise<void> };
let accept: { name: string; text: string }[];
let reject: { name: string; text: string }[];

beforeAll(async () => {
	scenes = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
	accept = await collection('accept');
	reject = await collection('reject');
	root = await tempDir('ph-decks-');
	for (const { name, text } of accept) {
		await mkdir(join(root.dir, 'decks', name), { recursive: true });
		await writeFile(join(root.dir, 'decks', name, 'deck.json'), text);
	}
	for (const { name, text } of reject) {
		await mkdir(join(root.dir, 'decks', folderOf(name)), { recursive: true });
		await writeFile(join(root.dir, 'decks', folderOf(name), 'deck.json'), text);
	}
});

afterAll(async () => {
	await root?.cleanup();
});

describe('openDeck', () => {
	it('accept/ 의 덱을 모두 열고 errors 가 없다', async () => {
		expect(accept.length).toBeGreaterThanOrEqual(8);
		for (const { name, text } of accept) {
			const opened = await openDeckWithTakes({ contentRoot: root.dir, id: name, scenes });
			expect(opened, name).toMatchObject({ ok: true });
			if (!opened.ok) continue;
			expect(opened.deck.id, name).toBe(name);
			expect(issueRules(opened.warnings), name).toEqual(WARNED[name] ?? []);
			// 읽기는 파일의 바이트를 바꾸지 않는다
			expect(await readFile(join(root.dir, 'decks', name, 'deck.json'), 'utf8'), name).toBe(text);
		}
	});

	it('reject/<규칙>--… 의 덱은 파일 이름의 규칙 하나로 거절한다', async () => {
		expect(reject.length).toBeGreaterThanOrEqual(8);
		const covered = new Set<string>();
		for (const { name } of reject) {
			const rule = name.slice(0, name.indexOf('--'));
			const opened = await openDeckWithTakes({ contentRoot: root.dir, id: folderOf(name), scenes });
			expect(opened, name).toMatchObject({ ok: false });
			if (opened.ok) continue;
			expect(issueRules(opened.errors), name).toEqual([rule]);
			expect(opened.errors.map((issue) => issue.path), name).toEqual(REJECT_PATHS[name]);
			for (const issue of opened.errors) {
				expect(issue.path, name).toMatch(/^(?:\/[^/]*)*$/);
				expect(issue.message, name).toMatch(/[가-힣]/);
			}
			covered.add(rule);
		}
		// 자리를 적은 덱과 모음의 덱이 같다
		expect(Object.keys(REJECT_PATHS).sort()).toEqual(reject.map(({ name }) => name).sort());
		// 파일로 둘 수 있는 거절 규칙을 모음이 모두 쓴다
		expect([...covered].sort()).toEqual([
			'beat-at-range-start',
			'beat-order',
			'beat-out-of-range',
			'deck-shape',
			'deck-version-newer',
			'duplicate-segment-id',
			'prop-field'
		]);
	});

	it('openDeck 은 id 꼴이 아니면 invalid-deck-id, 그 id의 파일이 없으면 deck-not-found 로 답한다', async () => {
		for (const id of ['../decks', 'Nine-Stops', '', 'a/b', 'a--b']) {
			const opened = await openDeck({ contentRoot: root.dir, id, scenes });
			expect(opened, id).toMatchObject({ ok: false, errors: [{ rule: 'invalid-deck-id', path: '' }] });
		}
		const missing = await openDeck({ contentRoot: root.dir, id: 'not-here', scenes });
		expect(missing).toMatchObject({ ok: false, errors: [{ rule: 'deck-not-found', path: '' }] });
		if (!missing.ok) expect(missing.errors[0]?.message).toContain('decks/not-here/deck.json');
		// 폴더는 있어도 deck.json 이 없으면 같다
		await mkdir(join(root.dir, 'decks', 'empty-folder'), { recursive: true });
		expect(await openDeck({ contentRoot: root.dir, id: 'empty-folder', scenes })).toMatchObject({
			ok: false,
			errors: [{ rule: 'deck-not-found' }]
		});
		// 내용 폴더에 decks/ 가 없어도 같다
		const bare = await tempDir('ph-bare-');
		try {
			expect(await openDeck({ contentRoot: bare.dir, id: 'nine-stops', scenes })).toMatchObject({
				ok: false,
				errors: [{ rule: 'deck-not-found' }]
			});
		} finally {
			await bare.cleanup();
		}
	});
});

it('lacksDeck 은 파일이 없거나 id 꼴이 아닐 때만 없는 덱이라고 한다. 있지만 열지 못하는 덱은 편집 화면이 까닭을 말한다', async () => {
	const content = await tempDir('ph-lacks-deck-');
	try {
		await mkdir(join(content.dir, 'decks/empty-folder'), { recursive: true });
		await mkdir(join(content.dir, 'decks/broken'));
		await writeFile(join(content.dir, 'decks/broken/deck.json'), '{');
		await writeFile(join(content.dir, 'deck.json'), '{}');
		const lacks: Record<string, boolean> = {};
		for (const id of ['broken', 'empty-folder', 'not-here', '..', '../decks/broken', 'Not Here']) lacks[id] = await lacksDeck(content.dir, id);
		expect(lacks).toEqual({ broken: false, 'empty-folder': true, 'not-here': true, '..': true, '../decks/broken': true, 'Not Here': true });
	} finally {
		await content.cleanup();
	}
});

describe('listDecks', () => {
	it('listDecks 는 읽지 못한 덱(파일을 읽지 못한 덱 포함)을 unreadable 에 싣고 나머지를 decks 에 보인다', async () => {
		const content = await tempDir('ph-list-');
		try {
			const decks = join(content.dir, 'decks');
			const put = async (folder: string, text: string): Promise<void> => {
				await mkdir(join(decks, folder), { recursive: true });
				await writeFile(join(decks, folder, 'deck.json'), text);
			};
			const text = (name: string): string => accept.find((d) => d.name === name)?.text ?? '';
			await put('tall-canvas', text('tall-canvas'));
			await put('no-segments', text('no-segments'));
			await put('unknown-scene', text('unknown-scene'));
			await put('broken', '{ "v": 1');
			await put('beat-order-descending', reject.find((d) => d.name === 'beat-order--descending')?.text ?? '');
			// id 꼴이 아닌 폴더와 폴더가 아닌 항목은 건너뛴다
			await put('Not_A_Deck', text('tall-canvas'));
			await put('.hidden', text('tall-canvas'));
			await writeFile(join(decks, 'notes.md'), '덱이 아니다\n');
			await mkdir(join(decks, 'no-file'));
			// deck.json 자리에 폴더가 있으면 읽지 못한다(EISDIR. root 로 돌아도 같다). 그 덱의 일이라 목록 전체를 막지 않는다
			await mkdir(join(decks, 'folder-in-place', 'deck.json'), { recursive: true });

			const list = await listDecks({ contentRoot: content.dir, scenes });
			// 태그는 덱 파일의 바이트에서 낸다. 저장 주소가 주는 ETag와 같은 꼴이다
			const tag = (name: string) => '"' + createHash('sha256').update(text(name)).digest('hex') + '"';
			// 덱마다 구간 수와 쓰는 장면을 싣는다. 구간이 없는 덱은 0 이다
			expect(list.decks).toEqual([
				{ id: 'no-segments', tag: tag('no-segments'), title: '빈 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 0, scenes: [], warnings: [] },
				{ id: 'tall-canvas', tag: tag('tall-canvas'), title: '16:10 캔버스', canvas: { w: 1280, h: 800 }, theme: 'default', segmentCount: 2, scenes: ['quote-card', 'bar-chart'], warnings: [] },
				{
					id: 'unknown-scene',
					tag: tag('unknown-scene'),
					title: '없는 장면',
					canvas: { w: 1280, h: 720 },
					theme: 'default',
					segmentCount: 2,
					scenes: ['quote-card', 'pie-chart'],
					missing: [{ number: 2, scene: 'pie-chart', segment: 'gone' }],
					warnings: [expect.objectContaining({ rule: 'unknown-scene', path: '/segments/1/scene' })]
				}
			]);
			// 읽지 못한 덱은 제목이나 캔버스를 지어내지 않는다
			expect(list.unreadable.map((u) => [u.id, issueRules(u.errors)])).toEqual([
				['beat-order-descending', ['beat-order']],
				['broken', ['deck-shape']],
				['folder-in-place', ['deck-unreadable']],
				['no-file', ['deck-not-found']]
			]);
			for (const u of list.unreadable) expect(Object.keys(u).sort()).toEqual(['errors', 'id']);
			// 글은 내용 폴더 안의 자리와 오류 코드를 말하고 기기의 절대 경로를 싣지 않는다
			const unreadable = list.unreadable.find((u) => u.id === 'folder-in-place')?.errors ?? [];
			expect(unreadable).toEqual([{ rule: 'deck-unreadable', path: '', message: expect.stringContaining('decks/folder-in-place/deck.json') }]);
			expect(unreadable[0]?.message).toContain('EISDIR');
			expect(unreadable[0]?.message).not.toContain(content.dir);
			// openDeck 도 같은 규칙으로 답한다
			expect(await openDeck({ contentRoot: content.dir, id: 'folder-in-place', scenes })).toEqual({ ok: false, errors: unreadable });
		} finally {
			await content.cleanup();
		}
	});

	it('decks/ 가 없는 내용 폴더는 빈 목록이다', async () => {
		const bare = await tempDir('ph-bare-');
		try {
			expect(await listDecks({ contentRoot: bare.dir, scenes })).toEqual({ decks: [], unreadable: [] });
		} finally {
			await bare.cleanup();
		}
	});
});

describe('formatDeck', () => {
	it('formatDeck 은 accept/ 의 파일을 바이트까지 같게 다시 쓴다', async () => {
		for (const { name, text } of accept) {
			const opened = await openDeckWithTakes({ contentRoot: root.dir, id: name, scenes });
			expect(opened.ok, name).toBe(true);
			if (opened.ok) expect(formatDeck(opened.deck), name).toBe(text);
		}
	});
});
