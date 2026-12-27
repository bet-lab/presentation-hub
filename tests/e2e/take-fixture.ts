/**
 * 슬라이드의 버전을 보는 시험들이 함께 쓰는 허브. 새로 지은 덱만 넣은 일회용 Git 저장소를 연다. 허브는 작업자마다 하나이고 시험마다 제 덱을
 * 고치므로, 시험끼리 차례를 가리지 않는다.
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { webkit } from 'playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { DeckJson, SegmentJson, TakeJson } from '../../src/slices/deck-editing/index.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';
import { unlessNavigating } from '../helpers/navigating.ts';
import { sceneTs } from '../helpers/pinned.ts';
import { format } from './editor-list-fixture.ts';

/** 무대가 처음 그리거나 허브가 첫 세대를 짓는 것을 기다린다 */
export const WAIT = { timeout: 45_000 };
/** 저장 하나는 후보를 지어 장면을 그려 본 뒤에 끝난다 */
export const SAVED = { timeout: 90_000 };

/** 단계마다 줄이 하나씩 느는 장면. 화면의 글만 보고 어느 버전의 어느 단계인지 안다 */
const SCENE = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { props, progress }: SceneInput = $props();
</script>

<h2>{String(props.title ?? '')}</h2>
{#if progress >= 0.5}<p>첫 줄</p>{/if}
{#if progress >= 1}<p>둘째 줄</p>{/if}

<style>
	h2 { margin: 80px; font-size: 56px; }
	p { margin: 20px 80px; font-size: 40px; }
</style>
`;

type Look = Partial<Pick<SegmentJson, 'beats' | 'notes'>>;
type Place = Partial<Pick<SegmentJson, 'enter' | 'part'>>;
/** 도착 다음에 두 단계가 있다 */
export const BEATS = [{ at: 0.5 }, { at: 1 }];
const look = (title: string, { beats = [], notes }: Look = {}) =>
	({ sceneVersion: 1, seed: 1, props: { title }, beats, ...(notes === undefined ? {} : { notes }) });
export const slide = (id: string, title: string, { enter, part, takes, ...more }: Look & Place & { takes?: TakeJson[] } = {}): SegmentJson => {
	const { notes, ...rest } = look(title, more);
	return { id, scene: 'steps', ...rest, ...(enter && { enter }), ...(part && { part }), ...(notes === undefined ? {} : { notes }), ...(takes && { takes }) };
};
/** 구간의 본문이 그 내용인 버전 */
export const used = (id: string, name: string, more: { why?: string; pair?: string } = {}): TakeJson => ({ id, name, made: '2026-12-01', ...more, use: true });
/** 남긴 버전 */
export const kept = (id: string, name: string, title: string, { at, why, pair, ...more }: Look & { at?: string; why?: string; pair?: string } = {}): TakeJson =>
	({ id, name, made: '2026-12-01', ...(why && { why }), ...(pair && { pair }), scene: 'steps', ...(at && { at }), ...look(title, more) });
export const deckOf = (id: string, segments: SegmentJson[]): DeckJson =>
	({ v: 1, id, title: '버전 ' + id, canvas: { w: 1280, h: 720 }, theme: 'default', segments });

/** 시험이 더 넣을 장면의 이름과 그리는 코드 */
type Scenes = Record<string, string>;

/** bare는 장면을 넣기 전의 커밋이다 */
async function openSite(engine: string, decks: (bare: string) => DeckJson[], scenes: Scenes) {
	const { dir, cleanup } = await tempDir('ph-takes-');
	try {
		const root = join(dir, 'live');
		await mkdir(root, { recursive: true });
		const git = gitIn(root);
		const commit = async (title: string) => {
			await git('add', '--all');
			await git('commit', '-qm', title);
			return (await git('rev-parse', 'HEAD')).trim();
		};
		for (const file of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', file), join(root, file));
		await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
		await git('init', '-q', '-b', 'main');
		const originals = new Map(decks(await commit('빈 내용')).map((deck) => [deck.id, deck]));
		const code = (scene: string, svelte: string) => writeFile(join(root, 'scenes', scene, 'Scene.svelte'), svelte);
		for (const [scene, svelte] of Object.entries({ steps: SCENE, ...scenes })) {
			await mkdir(join(root, 'scenes', scene), { recursive: true });
			await writeFile(join(root, 'scenes', scene, 'scene.ts'), sceneTs(scene));
			await writeFile(join(root, 'scenes', scene, 'preview.json'), '{ "title": "미리보기" }\n');
			await code(scene, svelte);
		}
		for (const deck of originals.values()) {
			await mkdir(join(root, 'decks', deck.id), { recursive: true });
			await writeFile(join(root, 'decks', deck.id, 'deck.json'), format(deck));
		}
		await commit('버전이 있는 덱');
		const hub = await startHub({ content: root, env: {
			HOME: dir, XDG_CONFIG_HOME: dir, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', HUB_CAPTURE_ENGINE: engine,
			PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())), HUB_AUTOSAVE_MS: '600000', pnpm_config_offline: 'true'
		} });
		const original = (id: string) => {
			const deck = originals.get(id);
			if (!deck) throw new Error('시험에 없는 덱이다: ' + id);
			return deck;
		};
		return {
			url: hub.url, original, output: hub.output,
			/** 저장된 덱의 원문 */
			raw: (id: string) => git('show', 'HEAD:decks/' + id + '/deck.json'),
			/** 장면의 코드를 고친다. 커밋하지는 않는다 */
			code,
			/** 허브 밖에서 커밋하고 그 이름을 준다 */
			commit,
			/** 다른 탭이 저장하듯 그 덱으로 바꾼다 */
			async save(deck: DeckJson) {
				const at = hub.url + '/api/decks/' + deck.id;
				const etag = (await fetch(at)).headers.get('etag') ?? '';
				const saved = await fetch(at, {
					method: 'PUT', body: format(deck), headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': etag }
				});
				if (!saved.ok) throw new Error('덱을 저장하지 못했다: ' + saved.status + ' ' + await saved.text());
			},
			/** 허브가 맡는 실험을 만든다 */
			async experiment(name: string) {
				const { base }: { base: string } = await (await fetch(hub.url + '/api/experiments')).json();
				const made = await fetch(hub.url + '/api/experiments', {
					method: 'POST', body: JSON.stringify({ action: 'create', name, base }),
					headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' }
				});
				if (!made.ok) throw new Error('실험을 만들지 못했다: ' + made.status + ' ' + await made.text());
				return { raw: (id: string) => gitIn(join(root + '.workspaces', name))('show', 'HEAD:decks/' + id + '/deck.json') };
			},
			close: () => cleanAll([hub.close, cleanup])
		};
	} catch (error) {
		await cleanup();
		throw error;
	}
}

export type Site = Awaited<ReturnType<typeof openSite>>;

/** 파일마다 넣을 덱과 장면을 정해 시험을 만든다 */
export const testWith = (decks: (bare: string) => DeckJson[], scenes: Scenes = {}) => base.extend<{ log: void }, { site: Site }>({
	site: [async ({ browserName }, use) => {
		const site = await openSite(browserName, decks, scenes);
		try {
			await use(site);
		} finally {
			await site.close();
		}
	}, { scope: 'worker', timeout: 180_000 }],
	log: [async ({ site }, use, info) => {
		await use();
		if (info.status !== info.expectedStatus) await info.attach('hub.log', { body: site.output() });
	}, { auto: true }]
});

export const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
/** 목록에서 그 구간의 줄 */
export const row = (page: Page, id: string) => page.locator('[data-group="' + id + '"]');
/** 무대 아래 줄에서 그 버전의 단추 */
export const take = (page: Page, id: string) => page.locator('[data-takes] [data-take="' + id + '"]');
/** 플레이어가 지금 보이는 슬라이드의 제목과 줄 */
export const lines = (frame: Locator) => frame.contentFrame().locator('.ph-stage:not([inert])').locator('h2, p').allTextContents();

/** 장면을 다시 지어 플레이어 문서가 바뀌는 동안에도 새 무대에 그 제목이 그려질 때까지 기다린다. */
export const staged = (page: Page, title: string) =>
	expect.poll(() => unlessNavigating(async () => (await lines(page.locator('[data-editor-stage] iframe')))[0]), WAIT).toBe(title);

/** 편집 화면을 열고 무대가 그 구간을 그릴 때까지 기다린다 */
export async function openEditor(page: Page, at: string, id: string) {
	await page.goto(at + '/decks/' + id.split('?')[0] + '/edit' + (id.includes('?') ? '?' + id.split('?')[1] : ''));
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', WAIT);
	await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', /.+/, WAIT);
}

/** 화면의 저장이 끝난 뒤 커밋된 원문을 덱으로 읽는다. 원문이 바뀔 때까지 기다린다 */
export async function savedDeck(page: Page, raw: () => Promise<string>, before: string): Promise<DeckJson> {
	await expect.poll(raw, SAVED).not.toBe(before);
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', SAVED);
	return JSON.parse(await raw());
}

/** 되돌린 덱이 처음 바이트로 저장된다 */
export async function restored(page: Page, site: Site, id: string) {
	await expect.poll(() => site.raw(id), SAVED).toBe(format(site.original(id)));
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', SAVED);
	await expect(button(page, '되돌리기')).toBeDisabled();
}
