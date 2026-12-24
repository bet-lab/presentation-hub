// deck-catalog 가 내용 폴더의 덱 파일을 읽는다. 계약 시험의 덱 모음(tests/contract/decks/)을 리포 밖 임시 내용 폴더의
// decks/<id>/deck.json 으로 옮겨 openDeck·listDecks 로 열고, formatDeck 이 받은 파일을 바이트까지 같게 다시 쓰는지 본다.
// 파일 없이 볼 수 있는 경우는 슬라이스 안의 단위 시험(src/slices/deck-editing/*.test.ts)이 본다.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDeck } from '../../src/slices/deck-editing/index.server.ts';
import { listDecks, openDeck } from '../../src/apps/decks.server.ts';
import type { DeckIssueJson, SceneMetaListJson } from '../../src/slices/deck-catalog/index.server.ts';
import { tempDir } from '../helpers/build.ts';

const DECKS = fileURLToPath(new URL('../contract/decks/', import.meta.url));

/** 모음의 파일 이름(.json 을 뗀 것)과 바이트. 이름 차례다 */
const collection = async (dir: 'accept' | 'reject'): Promise<{ name: string; text: string }[]> => {
	const names = (await readdir(join(DECKS, dir))).filter((n) => n.endsWith('.json')).sort();
	return Promise.all(names.map(async (n) => ({ name: n.slice(0, -'.json'.length), text: await readFile(join(DECKS, dir, n), 'utf8') })));
};

/** reject/<규칙>--<설명> 의 덱을 둘 폴더 이름. 덱 id 에는 -- 가 없으므로 - 하나로 잇는다 */
const folderOf = (name: string): string => name.replace('--', '-');

const issueRules = (issues: DeckIssueJson[]): string[] => [...new Set(issues.map((i) => i.rule))];

/**
 * reject/ 의 덱마다 걸려야 할 자리(JSON 포인터). 규칙 이름만 보면 뜻한 검사가 아닌 다른 꼴 오류로 거절돼도 통과하므로,
 * 모음의 덱마다 뜻한 까닭 하나의 자리를 적는다. 모음에 덱을 더하면 여기도 더한다
 */
const REJECT_PATHS: Record<string, string[]> = {
	'beat-at-range-start--at-zero': ['/segments/0/beats/0'],
	'beat-order--descending': ['/segments/0/beats/1'],
	'beat-order--repeated': ['/segments/0/beats/1'],
	'beat-out-of-range--before-range-start': ['/segments/0/beats/0'],
	'beat-out-of-range--past-range-end': ['/segments/0/beats/1'],
	'deck-shape--bad-deck-id': ['/id'],
	'deck-shape--bad-derived-from': ['/derivedFrom'],
	'deck-shape--bad-scene-id': ['/segments/0/scene'],
	'deck-shape--beat-at-above-one': ['/segments/0/beats/0/at'],
	'deck-shape--beat-missing-at': ['/segments/0/beats/0/at'],
	'deck-shape--beat-not-object': ['/segments/0/beats/0'],
	'deck-shape--beat-notes-not-string': ['/segments/0/beats/0/notes'],
	'deck-shape--beat-unknown-key': ['/segments/0/beats/0/wait'],
	'deck-shape--beats-not-array': ['/segments/0/beats'],
	'deck-shape--blank-source': ['/segments/0/source'],
	'deck-shape--blank-title': ['/title'],
	'deck-shape--canvas-4-3': ['/canvas/h'],
	'deck-shape--canvas-not-object': ['/canvas'],
	'deck-shape--canvas-unknown-key': ['/canvas/dpi'],
	'deck-shape--canvas-width': ['/canvas/w'],
	'deck-shape--cut-with-duration': ['/segments/1/enter/dur'],
	'deck-shape--deck-unknown-key': ['/subtitle'],
	'deck-shape--dur-too-long': ['/segments/0/beats/0/dur'],
	'deck-shape--empty-ease': ['/segments/0/beats/0/ease'],
	'deck-shape--empty-part': ['/segments/0/part'],
	'deck-shape--empty-segment-id': ['/segments/0/id'],
	'deck-shape--empty-title': ['/title'],
	'deck-shape--empty-transition-kind': ['/segments/0/enter/kind'],
	'deck-shape--enter-not-object': ['/segments/0/enter'],
	'deck-shape--id-differs-from-folder': ['/id'],
	'deck-shape--known-transition-negative-dur': ['/segments/0/enter/dur'],
	'deck-shape--missing-title': ['/title'],
	'deck-shape--negative-auto': ['/segments/0/beats/0/auto'],
	'deck-shape--negative-dur': ['/segments/0/beats/0/dur'],
	'deck-shape--not-json': [''],
	'deck-shape--not-object': [''],
	'deck-shape--notes-not-string': ['/segments/0/notes'],
	'deck-shape--number-overflow': ['/segments/0/props/scale'],
	'deck-shape--page-frame-not-boolean': ['/pageFrame'],
	'deck-shape--params-nested-too-deep': ['/segments/0/enter/params/tree'],
	'deck-shape--props-nested-too-deep': ['/segments/0/props/tree'],
	'deck-shape--props-not-object': ['/segments/0/props'],
	'deck-shape--range-length': ['/segments/0/range/1'],
	'deck-shape--range-reversed': ['/segments/0/range'],
	'deck-shape--scene-version-zero': ['/segments/0/sceneVersion'],
	'deck-shape--seed-negative': ['/segments/0/seed'],
	'deck-shape--seed-not-integer': ['/segments/0/seed'],
	'deck-shape--seed-out-of-range': ['/segments/0/seed'],
	'deck-shape--segment-not-object': ['/segments/0'],
	'deck-shape--segment-page-frame-true': ['/segments/0/pageFrame'],
	'deck-shape--segments-not-array': ['/segments'],
	'deck-shape--source-not-string': ['/segments/0/source'],
	'deck-shape--theme-two-variants': ['/theme'],
	'deck-shape--title-not-string': ['/title'],
	'deck-shape--transition-missing-kind': ['/segments/0/enter/kind'],
	'deck-shape--transition-params-not-object': ['/segments/0/enter/params'],
	'deck-shape--transition-unknown-key': ['/segments/0/enter/speed'],
	'deck-shape--unknown-key': ['/segments/0/beat'],
	'deck-shape--unknown-transition-negative-dur': ['/segments/0/enter/dur'],
	'deck-shape--unknown-transition-nested-too-deep': ['/segments/0/enter/edge'],
	'deck-shape--unknown-transition-number-overflow': ['/segments/0/enter/edge/soft/1'],
	'deck-shape--version-missing': ['/v'],
	'deck-shape--version-not-integer': ['/v'],
	'deck-shape--version-string': ['/v'],
	'deck-shape--version-zero': ['/v'],
	'deck-version-newer--v2': ['/v'],
	'duplicate-segment-id--same-id-twice': ['/segments/1/id'],
	'prop-field--bad-media-ref': ['/segments/0/props/backdrop'],
	'prop-field--boolean-not-boolean': ['/segments/0/props/goal'],
	'prop-field--list-not-array': ['/segments/0/props/tiles'],
	'prop-field--missing-field': ['/segments/0/props/align'],
	'prop-field--number-above-max': ['/segments/0/props/values/1'],
	'prop-field--text-not-string': ['/segments/0/props/title'],
	'prop-field--unknown-field': ['/segments/0/props/subtitle'],
	'prop-field--wrong-color': ['/segments/0/props/accent'],
	'prop-field--wrong-select': ['/segments/0/props/align']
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
			const opened = await openDeck({ contentRoot: root.dir, id: name, scenes });
			expect(opened, name).toMatchObject({ ok: true });
			if (!opened.ok) continue;
			expect(opened.deck.id, name).toBe(name);
			// 경고는 없는 장면을 가리키는 덱에만 있다
			expect(issueRules(opened.warnings), name).toEqual(name === 'unknown-scene' ? ['unknown-scene'] : []);
			// 읽기는 파일의 바이트를 바꾸지 않는다
			expect(await readFile(join(root.dir, 'decks', name, 'deck.json'), 'utf8'), name).toBe(text);
		}
	});

	it('reject/<규칙>--… 의 덱은 파일 이름의 규칙 하나로 거절한다', async () => {
		expect(reject.length).toBeGreaterThanOrEqual(8);
		const covered = new Set<string>();
		for (const { name } of reject) {
			const rule = name.slice(0, name.indexOf('--'));
			const opened = await openDeck({ contentRoot: root.dir, id: folderOf(name), scenes });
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
		expect(Object.keys(REJECT_PATHS).sort()).toEqual(reject.map(({ name }) => name));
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
			// 덱마다 구간 수를 싣는다. 구간이 없는 덱은 0 이다
			expect(list.decks).toEqual([
				{ id: 'no-segments', tag: tag('no-segments'), title: '빈 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 0, warnings: [] },
				{ id: 'tall-canvas', tag: tag('tall-canvas'), title: '16:10 캔버스', canvas: { w: 1280, h: 800 }, theme: 'default', segmentCount: 2, warnings: [] },
				{
					id: 'unknown-scene',
					tag: tag('unknown-scene'),
					title: '없는 장면',
					canvas: { w: 1280, h: 720 },
					theme: 'default',
					segmentCount: 2,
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
			const opened = await openDeck({ contentRoot: root.dir, id: name, scenes });
			expect(opened.ok, name).toBe(true);
			if (opened.ok) expect(formatDeck(opened.deck), name).toBe(text);
		}
	});
});
