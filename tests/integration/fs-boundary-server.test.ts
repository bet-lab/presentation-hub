import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveContentPaths } from '../../vite/content.ts';
import { fsBoundary } from '../../vite/fs-boundary.ts';
import { HUB_ROOT } from '../../vite/paths.ts';
import { isInside, realFile } from '../../vite/scenes/real-path.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

type Kind = 'example' | 'checkout' | 'link';
// given 은 PRESENTATION_CONTENT 로 넘기는 값(기본 예제는 넘기지 않는다), real 은 그 실제 경로다.
type Content = { given: string | undefined; real: string };

const CASES: { label: string; kind: Kind }[] = [
	{ label: '기본 예제', kind: 'example' },
	{ label: '바깥 체크아웃', kind: 'checkout' },
	{ label: '바깥 체크아웃을 가리키는 심볼릭 링크', kind: 'link' }
];

const BLOCKED = ['decks/demo/deck.json', 'media/manifest.jsonl', 'library/items/site-sample.json'];

let fixture: FixtureContent | undefined;
let linkParent: string | undefined;
// 내용 폴더와 같은 부모에 둔 파일. 이름이 겹치지 않게 만든다.
let sibling: string | undefined;

beforeAll(async () => {
	fixture = await copyFixtureContent();
	linkParent = await mkdtemp(join(tmpdir(), 'ph-link-'));
	await symlink(fixture.dir, join(linkParent, 'content'));
	sibling = join(dirname(realpathSync(fixture.dir)), `ph-sibling-${randomUUID()}.txt`);
	await writeFile(sibling, 'sibling', { flag: 'wx' });
});

afterAll(async () => {
	await Promise.all([sibling && rm(sibling, { force: true }), linkParent && rm(linkParent, { recursive: true, force: true })]);
	await fixture?.cleanup();
});

function contentOf(kind: Kind): Content {
	if (kind === 'example') return { given: undefined, real: join(HUB_ROOT, 'examples/content') };
	const given = kind === 'checkout' ? fixture!.dir : join(linkParent!, 'content');
	return { given, real: realpathSync(given) };
}

// /@fs 주소. 경로 조각은 encodeURI 한다.
function fsUrl(hub: Hub, path: string): URL {
	return new URL(`/@fs${encodeURI(path)}`, hub.url);
}

// 허용된 자리: 허브 뿌리, 내용의 scenes·themes. 그 자리이거나 그 안이면 된다.
function allowedRoots(c: Content): string[] {
	return [HUB_ROOT, join(c.real, 'scenes'), join(c.real, 'themes')];
}

function within(roots: string[], path: string): boolean {
	return roots.some((r) => path === r || isInside(r, path));
}

// 끊긴 링크도 있는 것으로 본다.
function exists(path: string): Promise<boolean> {
	return lstat(path).then(
		() => true,
		() => false
	);
}

// 브라우저가 주소를 열 때처럼 모듈을 따라 받는다. 정적 import 와 글자 그대로의 import("…") 를 모두 따라가므로
// 페이지가 부를 때 받는 장면 코드도 받는다. 받은 주소와 상태를 돌려준다.
async function crawl(hub: Hub, start: string): Promise<Map<string, number>> {
	const seen = new Map<string, number>();
	const queue = [new URL(start, hub.url)];
	const origin = new URL(hub.url).origin;
	while (queue.length > 0) {
		const url = queue.shift()!;
		if (url.origin !== origin || seen.has(url.pathname + url.search)) continue;
		const res = await fetch(url);
		seen.set(url.pathname + url.search, res.status);
		if (!res.ok) continue;
		const body = await res.text();
		// 상대 주소는 넘겨받은 뒤의 주소(/scenes/ → /scenes)를 기준으로 푼다.
		const base = new URL(res.url);
		for (const re of [/\bfrom\s*"([^"]+)"/g, /\bimport\s*"([^"]+)"/g, /\bimport\(\s*"([^"]+)"\s*\)/g, /<script[^>]+\bsrc="([^"]+)"/g])
			for (const m of body.matchAll(re)) if (/^\.{0,2}\//.test(m[1]!)) queue.push(new URL(m[1]!, base));
	}
	return seen;
}

describe.each(CASES)('$label', ({ kind }) => {
	let c: Content;
	let hub: Hub | undefined;

	beforeAll(async () => {
		c = contentOf(kind);
		hub = await startHub(c.given === undefined ? {} : { content: c.given });
	});

	afterAll(() => hub?.close());

	it('blocks direct reads of decks, media and library', async () => {
		for (const p of BLOCKED) expect((await fetch(fsUrl(hub!, join(c.real, p)))).status, p).toBe(403);
	});

	// 기본 예제는 허브 뿌리 안에 있어 뿌리 기준 주소로도 닿는다.
	if (kind === 'example')
		it('blocks the root-relative path of the default example deck', async () => {
			expect((await fetch(new URL('/examples/content/decks/demo/deck.json', hub!.url))).status).toBe(403);
		});

	it('serves scene files', async () => {
		expect((await fetch(fsUrl(hub!, join(c.real, 'scenes/sample-card/scene.ts')))).status).toBe(200);
	});

	// 바깥 체크아웃만 본다. 기본 예제의 부모와 바깥은 허브 뿌리라 열려 있는 것이 맞다.
	if (kind !== 'example') {
		it('does not open the parent folder of an external content checkout', async () => {
			expect((await fetch(fsUrl(hub!, sibling!))).status).toBe(403);
		});

		it('blocks a symlink inside scenes/ that points into decks/ or outside the content', async () => {
			const card = join(c.real, 'scenes/sample-card');
			const made: string[] = [];
			try {
				for (const [name, target] of [
					['leak', '../../decks'],
					['out', sibling!]
				] as const) {
					const link = join(card, name);
					// 내용 폴더는 실제 내용 리포일 수 있다(HUB_TEST_CONTENT). 있던 이름은 덮지 않는다.
					if (await exists(link)) throw new Error(`시험이 쓸 경로가 이미 있다: ${link}`);
					await symlink(target, link);
					made.push(link);
				}
				expect((await fetch(fsUrl(hub!, join(card, 'leak/demo/deck.json')))).status).toBe(403);
				expect((await fetch(fsUrl(hub!, join(card, 'out')))).status).toBe(403);
			} finally {
				await Promise.all(made.map((link) => rm(link, { force: true })));
			}
		});
	}

	it('configured fs.allow is exactly hub root, content scenes and content themes', () => {
		expect(fsBoundary(HUB_ROOT, resolveContentPaths(c.given, HUB_ROOT)).allow).toEqual(allowedRoots(c));
	});

	it('effective fs.allow has nothing outside the hub root, content scenes and content themes', async () => {
		const roots = allowedRoots(c);
		for (const entry of hub!.server.config.server.fs.allow) {
			expect(within(roots, entry), entry).toBe(true);
			expect(within(roots, realFile(entry)), entry).toBe(true);
		}

		// isFileLoadingAllowed 는 allow 와 따로 safeModulePaths 도 통과시킨다. 바깥 장면을 /scenes/ 로 한 번 띄운 뒤 본다.
		const loaded = await crawl(hub!, '/scenes/');
		// Vite 는 허브 뿌리 안의 파일을 뿌리 기준 주소로, 밖의 파일을 /@fs 주소로 내보낸다.
		const file = join(c.real, 'scenes/sample-card/Scene.svelte');
		const component = isInside(HUB_ROOT, file) ? `/${relative(HUB_ROOT, file)}` : `/@fs${file}`;
		const shown = [...loaded].filter(([url]) => url.startsWith(component));
		expect(shown.length, '장면 코드를 받지 못했다').toBeGreaterThan(0);
		expect(shown.every(([, status]) => status === 200)).toBe(true);

		// safeModulePaths 는 Vite 내부 값이라 공개 타입에 없다. isFileLoadingAllowed 가 이 값을 본다.
		const { safeModulePaths } = hub!.server.environments.client.config as unknown as { safeModulePaths: Set<string> };
		expect(safeModulePaths).toBeInstanceOf(Set);
		const safe = [...safeModulePaths];
		expect(safe).toContain(join(c.real, 'scenes/sample-card/Scene.svelte'));
		// 경로가 아닌 항목(가상 모듈 id)은 파일을 열지 않으므로 뺀다.
		for (const id of safe.filter((s) => s.startsWith('/'))) expect(within(roots, realFile(id)), id).toBe(true);
	});
});

it('refuses to start when a content scene id duplicates a builtin one', async () => {
	const real = realpathSync(fixture!.dir);
	const duplicate = join(real, 'scenes/title');
	if (await exists(duplicate)) throw new Error(`시험이 쓸 경로가 이미 있다: ${duplicate}`);
	await mkdir(duplicate);
	try {
		await writeFile(join(duplicate, 'scene.ts'), "export default { id: 'title' };\n");
		await writeFile(join(duplicate, 'Scene.svelte'), '<p>겹친 장면</p>\n');
		const err = await startHub({ content: fixture!.dir }).then(
			async (hub) => {
				await hub.close();
				return undefined;
			},
			(e: unknown) => e as Error
		);
		// 설정은 시험과 따로 묶이므로 instanceof 가 아니라 이름과 문구로 본다.
		expect(err?.name).toBe('DuplicateSceneError');
		expect(err?.message).toContain('장면 id 가 두 곳에 있다: title');
		expect(err?.message).toContain(join(HUB_ROOT, 'src/scenes/title'));
		expect(err?.message).toContain(duplicate);
	} finally {
		await rm(duplicate, { recursive: true, force: true });
	}
});
