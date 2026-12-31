/** 커밋에 묶은 장면을 쓰는 덱에서 덱 검사, PDF, 오프라인 파일, 촬영이 그 커밋의 모습으로 도는지 본다. 그리는 일은 촬영만 실제 브라우저로 한다. */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkMedia } from '../../src/apps/cli/check-media.ts';
import { openPrintDeck } from '../../src/apps/cli/print-deck.ts';
import { runAuthoring, type AuthoringCommand } from '../../src/apps/hub-server/authoring.server.ts';
import { segmentTitle } from '../../src/slices/deck-editing/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { deckCheckMain, pdfMain, type DeckCheckPorts } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { pinnedRepo, sceneSvelte, sceneTs, segment, withTake, type PinnedRepo } from '../helpers/pinned.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const MODULE = pathToFileURL(join(HUB, 'package.json')).href;
const boot = (html: string) => JSON.parse(/<script type="application\/json" id="ph-boot">(.*?)<\/script>/s.exec(html)?.[1] ?? '{}');

let repo: PinnedRepo;
let first = '';
let saved = '';
beforeAll(async () => {
	repo = await pinnedRepo();
	first = await repo.commit({
		'scenes/edited/scene.ts': sceneTs('edited'), 'scenes/edited/Scene.svelte': sceneSvelte('고치기 전'),
		'scenes/other/scene.ts': sceneTs('other'), 'scenes/other/Scene.svelte': sceneSvelte('다른 덱의 장면')
	});
	saved = await repo.commit({
		'scenes/edited/Scene.svelte': sceneSvelte('고친 뒤'),
		'scenes/other/Scene.svelte': sceneSvelte('다른 덱의 고친 장면'),
		'decks/talk/deck.json': deckJson({
			id: 'talk', title: '시험 덱',
			segments: [segment('old', { scene: `edited@${first}` }), segment('new', { scene: 'edited', props: { title: 'old' } })]
		}),
		// 다른 덱의 묶은 장면은 이 덱의 결과에 남지 않는다
		'decks/aside/deck.json': deckJson({ id: 'aside', title: '다른 덱', segments: [segment('one', { scene: `other@${first}` })] }),
		// 쓰지 않는 버전이 부른 옛 장면도 세대에는 있지만 이 덱의 결과에는 남지 않는다
		'decks/versions/deck.json': deckJson({
			id: 'versions', title: '버전 덱',
			segments: [withTake('one', 'edited', { scene: 'other', at: first, name: 'leak-name', props: { title: 'leak-text' }, notes: 'leak-notes' })]
		})
	});
});
afterAll(() => repo.cleanup());
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

async function printed(run: () => Promise<number>) {
	const seen = { out: '', err: '' };
	vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => { seen.out += String(chunk); return true; });
	vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => { seen.err += String(chunk); return true; });
	return { code: await run(), ...seen };
}

const check = (id: string, over: Partial<DeckCheckPorts> = {}) => printed(() =>
	deckCheckMain([id, '--json', '--content', repo.root], {}, HUB, MODULE, {
		listScenes: scanScenes, themeContract: HUB_THEME_CONTRACT, openDeck: openPrintDeck, checkMedia, expandDeck, segmentTitle,
		drawStops: async ({ documents }) =>
			documents.flatMap(({ indices }) => indices.map((at) => ({ at, ok: true, clearance: { reason: 'no-subtitle' }, findings: [], missing: [] }))),
		themeWarning: () => '',
		...over
	}));

/** 오프라인 파일로 굽고 그 안의 덱과 글을 준다 */
async function baked(id: string) {
	const cache = join(repo.dir, 'bake-cache');
	const child = spawn(process.execPath, ['build/bake.js', id, '--content', repo.root], {
		cwd: HUB, env: { ...process.env, INIT_CWD: HUB, HUB_CACHE_DIR: cache }, stdio: ['ignore', 'ignore', 'pipe']
	});
	let err = '';
	child.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
	expect(await new Promise((resolve) => child.once('close', resolve)), err).toBe(0);
	const html = await readFile(join(cache, `exports/${id}.html`), 'utf8');
	const { data } = JSON.parse(/<script type="application\/json" id="ph-data">(.*?)<\/script>/s.exec(html)?.[1] ?? '{}');
	return { html, scenes: data.sceneMetas.scenes.map(({ id }: { id: string }) => id).sort() };
}

/** 찍을 문서와, 그 문서가 싣는 장면마다의 코드. 세대는 명령이 끝나면 지워진다 */
const pdfOf = async (id: string) => {
	let document = '';
	const codes: Record<string, string> = {};
	const ran = await printed(() => pdfMain([id, '--content', repo.root, '--out', join(repo.dir, id + '.pdf')], {}, HUB, MODULE, {
		listScenes: scanScenes, themeContract: HUB_THEME_CONTRACT, openDeck: openPrintDeck, expandDeck,
		capturePdf: async (o) => {
			document = o.document;
			for (const [scene, { js }] of Object.entries<{ js: string }>(boot(document).scenes)) {
				codes[scene] = await readFile(join(o.generationDir, js.split('/').slice(3).join('/')), 'utf8');
			}
			return { ok: true, pdf: new TextEncoder().encode('%PDF-1.7\n'), pages: 2 };
		}
	}));
	expect(ran.code, ran.err).toBe(0);
	return { document, codes };
};

describe('묶은 장면을 쓰는 덱', { timeout: 120_000 }, () => {
	it('덱 검사가 의존성을 설치하지 않은 내용에서도 원래 저장소의 커밋을 꺼내 모두 그린다', async () => {
		const scenes: string[][] = [];
		const ran = await check('talk', {
			drawStops: async ({ documents }) => documents.flatMap(({ document, indices }) => {
				scenes.push(Object.keys(boot(document).scenes));
				return indices.map((at) => ({ at, ok: true, clearance: { reason: 'no-subtitle' }, findings: [], missing: [] }));
			})
		});
		expect(ran.code, ran.out + ran.err).toBe(0);
		expect(JSON.parse(ran.out)).toMatchObject({ stops: 2, drawn: 2, issues: [] });
		expect(scenes).toEqual([[`edited@${first}`], ['edited']]);
	});

	it('덱 검사가 짓지 못한 묶은 장면을 쓰는 구간이면 오류로, 쓰지 않는 버전이면 경고로 까닭과 함께 알린다', async () => {
		const lost = 'f'.repeat(40);
		const segments = [segment('used', { scene: `edited@${lost}` }), withTake('kept', 'edited', { scene: 'edited', at: lost })];
		await repo.put({ 'decks/broken/deck.json': deckJson({ id: 'broken', title: '깨진 덱', segments }) });
		try {
			const ran = await check('broken');
			expect(ran.code, ran.out + ran.err).toBe(1);
			const { issues, drawn } = JSON.parse(ran.out);
			expect(drawn).toBe(1);
			expect(issues).toEqual([
				expect.objectContaining({ level: 'error', rule: 'pinned-scene', path: '/scene', message: expect.stringMatching(/^장면 edited@f+ 을 그릴 수 없습니다\. .*찾지 못했습니다/) }),
				expect.objectContaining({ level: 'warning', rule: 'pinned-scene', path: '/takes/0/at', message: expect.stringMatching(/^쓰지 않는 버전의 장면/) })
			]);
		} finally {
			await repo.put({ 'decks/broken': null });
		}
	});

	it('PDF 는 그 덱이 쓰는 장면만 실은 문서를 찍는다', async () => {
		const { document, codes } = await pdfOf('talk');
		expect(Object.keys(codes)).toEqual(['edited', `edited@${first}`]);
		expect(codes[`edited@${first}`]).toContain('고치기 전');
		expect(document).not.toContain('other@');
	});

	it('쓰지 않는 버전의 옛 장면과 글은 PDF 와 오프라인 파일에 남지 않는다', async () => {
		const { document, codes } = await pdfOf('versions');
		const { html, scenes } = await baked('versions');
		expect([Object.keys(codes), scenes]).toEqual([['edited'], ['edited']]);
		expect(html).toContain('고친 뒤');
		const kept = ['leak-', '다른 덱의', first];
		expect([document, html].map((text) => kept.filter((word) => text.includes(word)))).toEqual([[], []]);
	});

	it('오프라인 파일에 그 커밋의 장면을 싣고, 다른 덱의 장면은 싣지 않는다', async () => {
		const { html, scenes } = await baked('talk');
		expect(scenes).toEqual(['edited', `edited@${first}`]);
		for (const text of ['고치기 전', '고친 뒤']) expect(html).toContain(text);
		expect(html).not.toContain('다른 덱의');
	});

	it('촬영은 그 커밋의 모습을 찍고, 장면 목록에는 덱 명령이 쓰도록 묶은 장면을 함께 준다', async () => {
		vi.stubEnv('pnpm_config_offline', 'true');
		const run = (command: AuthoringCommand) => runAuthoring({
			hubRoot: HUB, contentRoot: repo.root, commit: saved, testResources: false,
			cacheDir: join(repo.dir, 'shots'), captureEngine: 'chromium', memory: new Map()
		}, command, first);
		const pictures: Buffer[] = [];
		for (const stop of [0, 1]) {
			const shot = await run({ action: 'shot', deck: 'talk', stop });
			if (shot.state !== 'shot') throw new Error(JSON.stringify(shot));
			pictures.push(await readFile(shot.file));
		}
		expect(pictures[0]?.equals(pictures[1] ?? Buffer.alloc(0))).toBe(false);
		const listed = await run({ action: 'scenes' });
		if (listed.state !== 'scenes') throw new Error(JSON.stringify(listed));
		expect(listed.scenes.map(({ id }) => id)).toEqual(expect.arrayContaining(['edited', `edited@${first}`, `other@${first}`]));
	});
});

it.each([0, 2])('짓지 못한 묶은 장면은 파일의 segments[%i]에 한 번만 알린다', { timeout: 120_000 }, async (index) => {
	const segments = ['hidden', 'middle', 'last'].map((id, i) => segment(id, {
		scene: i === index ? 'edited@' + 'a'.repeat(40) : 'edited', ...(i === 0 && { skip: true })
	}));
	await repo.put({ 'decks/skipped/deck.json': deckJson({ id: 'skipped', title: '제외', segments }) });
	try {
		const ran = await check('skipped');
		expect(ran.code, ran.out + ran.err).toBe(index === 0 ? 0 : 1);
		expect(JSON.parse(ran.out).issues).toMatchObject([{
			level: index === 0 ? 'warning' : 'error', rule: 'pinned-scene',
			segment: { number: index + 1, id: segments[index].id }
		}]);
	} finally {
		await repo.put({ 'decks/skipped': null });
	}
});
