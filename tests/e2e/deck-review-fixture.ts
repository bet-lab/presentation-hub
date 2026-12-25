/** 공개 예제의 사본에서 실험을 만들고 고친 뒤 비교 화면을 연다. 실험은 제품의 명령과 요청으로만 만들고 저장한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { webkit } from 'playwright';
import { expect, test as base, type Page } from '@playwright/test';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';

export const format = (deck: DeckJson) => JSON.stringify(deck, null, 2) + '\n';
export const card = (id: string, title: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
export const deckOf = (id: string, title: string, segments: SegmentJson[]): DeckJson =>
	({ v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default', segments });
/** 장면 코드만 바뀌는 덱. 마지막 카드만 첫 멈춤점부터 달라진다. */
export const cards = deckOf('cards', '카드 묶음', [
	card('first', '첫째 카드'), card('second', '둘째 카드'), card('third', '셋째 카드'), card('late', '늦게 달라지는 카드', { beats: [{ at: 0.5 }, { at: 1 }] })
]);
export const SCENE = 'scenes/sample-card/Scene.svelte';
/** 이 두 파일이 없으면 처음 만드는 실험이 커밋해, 손대지 않은 실험에도 구간 밖의 변경으로 나온다. */
const SETUP = {
	'.gitignore': ['node_modules/', '.hub/', '.DS_Store', '.agents/skills/presentation-hub-*', '.claude/skills/presentation-hub-*', ''].join('\n'),
	'tsconfig.json': JSON.stringify({
		compilerOptions: {
			target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true, skipLibCheck: true, verbatimModuleSyntax: true,
			allowImportingTsExtensions: true, types: [],
			paths: { '@presentation-hub/scene-kit': ['./.hub/scene-kit/index.ts'], svelte: ['./.hub/svelte'], 'svelte/*': ['./.hub/svelte/*'] }
		},
		include: ['scenes/**/*.ts', 'scenes/**/*.svelte', '.hub/scene-kit/assets.d.ts']
	}, null, '\t') + '\n'
};

export type Trial = { root: string; read(id: string): Promise<DeckJson>; write(id: string, deck: DeckJson): Promise<void>; save(): Promise<string> };
type ReviewSite = Awaited<ReturnType<typeof reviewSite>>;

function signal(pid: number, name: 'SIGSTOP' | 'SIGCONT') {
	try {
		process.kill(pid, name);
	} catch {
		// 그 사이에 끝난 프로세스다.
	}
}

/** 저장을 기다리지 않게 자동 저장을 미뤄 두고, 실험은 hub save로 저장한다. */
export async function reviewSite(engine: 'chromium' | 'webkit' = 'chromium') {
	const repo = await contentRepo();
	const home = dirname(repo.root);
	const git = { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' };
	const put = async (root: string, id: string, deck: DeckJson) => {
		await writeFile(join(root, 'decks', id, 'deck.json'), format(deck));
	};
	const get = async (root: string, id: string): Promise<DeckJson> => JSON.parse(await readFile(join(root, 'decks', id, 'deck.json'), 'utf8'));
	try {
		await repo.git('mv', 'decks/demo', 'decks/cards');
		await put(repo.root, 'cards', cards);
		for (const [path, text] of Object.entries(SETUP)) await writeFile(join(repo.root, path), text);
		await repo.git('add', '--all');
		await repo.git('commit', '-qm', '카드 묶음');
		const hub = await startHub({
			content: repo.root, env: {
				...git, HUB_AUTOSAVE_MS: '600000', HUB_CAPTURE_ENGINE: engine, pnpm_config_offline: 'true',
				PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath()))
			}
		});
		const command = async (cwd: string, ...args: string[]) => {
			const { code, output } = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
			if (code !== 0) throw new Error(args.join(' ') + ' ' + code + '\n' + output + hub.output());
			return output;
		};
		const send = (path: string, method: string, body: string, headers: Record<string, string> = {}) =>
			fetch(hub.url + path, { method, body, headers: { origin: hub.url, 'content-type': 'application/json', ...headers } });
		return {
			url: hub.url, repo, command, send,
			head: async (root: string) => (await gitIn(root)('rev-parse', 'HEAD')).trim(),
			/** 파일 편집자가 맡는 실험 */
			async take(name: string): Promise<Trial> {
				await command(home, 'try', name);
				const root = join(repo.root + '.workspaces', name);
				return {
					root, read: (id) => get(root, id), write: (id, deck) => put(root, id, deck), save: () => command(root, 'save')
				};
			},
			/** 허브가 맡는 실험 */
			async create(name: string) {
				const { base }: { base: string } = await (await fetch(hub.url + '/api/experiments')).json();
				const made = await send('/api/experiments', 'POST', JSON.stringify({ action: 'create', name, base }), { 'if-none-match': '*' });
				if (!made.ok) throw new Error('실험을 만들지 못했다: ' + made.status + ' ' + await made.text());
			},
			/** 편집기의 저장과 같은 요청이다. workspace가 null이면 라이브다. */
			async edit(workspace: string | null, id: string, change: (deck: DeckJson) => DeckJson) {
				const path = '/api/' + (workspace ? 'w/' + workspace + '/' : '') + 'decks/' + id;
				const before = await fetch(hub.url + path);
				const deck: DeckJson = await before.json();
				const saved = await send(path, 'PUT', format(change(deck)), { 'if-match': before.headers.get('etag') ?? '' });
				if (!saved.ok) throw new Error('저장하지 못했다: ' + saved.status + ' ' + await saved.text());
			},
			/** 허브가 띄우는 빌더를 붙들어 새 세대가 나오지 않게 한다. 돌려주는 함수를 부르면 이어서 짓는다. */
			holdBuilds() {
				const held = new Set<number>();
				let holding = true;
				const watching = (async () => {
					for (; holding; await sleep(100)) {
						const { output } = await run('ps', ['-A', '-o', 'pid=,ppid=,command='], home);
						for (const line of output.split('\n')) {
							const [, pid, parent, command = ''] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
							if (Number(parent) !== hub.pid || !command.includes('builder.js')) continue;
							held.add(Number(pid));
							signal(Number(pid), 'SIGSTOP');
						}
					}
				})();
				return async () => {
					holding = false;
					await watching;
					for (const pid of held) signal(pid, 'SIGCONT');
				};
			},
			output: hub.output,
			close: () => cleanAll([() => hub.close(), repo.cleanup])
		};
	} catch (error) {
		await repo.cleanup();
		throw error;
	}
}

/** 구간 여섯 개를 저마다 다른 까닭으로 고친다. 예제의 글과 그림을 그대로 쓴다. */
export async function editPages({ read, write }: Trial) {
	const deck = await read('pages');
	const of = (id: string) => {
		const found = deck.segments.find((segment) => segment.id === id);
		if (!found) throw new Error('예제에 구간이 없다: ' + id);
		return found;
	};
	const [life, rule] = [of('life'), of('rule-30')];
	await write('pages', { ...deck, segments: [
		{ ...of('cover'), props: { title: '세포 자동자를 알린 글 세 편' } }, of('part'),
		{
			...life, props: { ...life.props, steps: ['산 칸은 이웃이 둘이나 셋이면 살아남는다', '죽은 칸은 이웃이 꼭 셋이면 살아난다'] },
			notes: '규칙 두 줄을 천천히 읽는다.'
		},
		of('count'),
		{
			...rule, props: {
				...rule.props, points: ['무늬는 여덟 가지뿐이지만, 규칙은 256개나 된다', '번호 30을 이진수로 쓴 00011110이 그대로 규칙표다', '한 칸에서 시작해도, 오른쪽은 무질서해 보인다']
			}, adjust: [{ at: '1/2', tag: 'div', of: 1, cols: [40, 60] }]
		},
		of('density'), { ...of('count'), id: 'four', seed: 11, props: { value: '4', unit: '갈래', description: '1차원 규칙의 무늬를 울프럼이 나눈 갈래의 수' } },
		of('rule-110'), { ...of('closing'), notes: '규칙보다 결과가 길었다고 말하고 맺는다.' }
	] });
}

/** 주석과 마지막 카드의 두 번째 화면만 바꾼다. */
export async function editScene({ root }: Pick<Trial, 'root'>) {
	const file = join(root, SCENE);
	const scene = await readFile(file, 'utf8');
	const next = scene.replace('let { props, canvas }', 'let { props, canvas, progress }')
		.replace('<h2>{title}</h2>', "<h2>{title}</h2>\n\t{#if progress > 0 && title.startsWith('늦게')}<p>두 번째 화면에만 있는 글</p>{/if}")
		.replace('<!-- 논리 캔버스', '<!-- 진행도에 따라 한 줄을 더 보인다.\n     논리 캔버스');
	if (next === scene) throw new Error('예제 장면의 글이 달라졌다');
	await writeFile(file, next);
}

export const open = async (page: Page, site: Pick<ReviewSite, 'url'>, name: string, search = '') => {
	await page.goto(site.url + '/w/' + name + '/changes' + search);
	await expect(page.locator('[data-changes-bar], [data-empty]').first()).toBeVisible({ timeout: 60_000 });
};

export const test = base.extend<object, { site: ReviewSite }>({
	site: [async ({ browserName }, use) => {
		const site = await reviewSite(browserName === 'webkit' ? 'webkit' : 'chromium');
		try {
			await use(site);
		} finally {
			await site.close();
		}
	}, { scope: 'worker', timeout: 180_000 }]
});
