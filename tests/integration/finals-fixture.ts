/** 최종본의 서비스와 주소를 실제 Git 저장소에서 연다. 굽기와 촬영의 답만 시험이 정한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defineScene, sceneMeta, text } from '@presentation-hub/scene-kit/core';
import { expect } from 'vitest';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { createWriteService, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { rewriteBakedData } from '../../src/slices/bake/index.server.ts';
import { bornIn, committedDeckHashes } from '../../src/slices/deck-catalog/index.server.ts';
import { blockedDeck, deckSaveApi, keptDeck, reopenedDeck, type SceneMetaListJson } from '../../src/slices/deck-editing/index.server.ts';
import { unusableDeckMedia } from '../../src/slices/media/index.server.ts';
import { createSceneCodes, withoutNotes } from '../../src/slices/stage-build/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { fixture, format } from './deck-save-fixture.ts';

const origin = 'https://hub.example';
export const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
export const tagOf = (bytes: Uint8Array | string) => '"' + sha(bytes) + '"';
export const deckFile = 'decks/talk/deck.json';

export const row = (id: string, scene: string, more: object = {}) => ({ id, scene, sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const talkOf = (old: string) => ({
	v: 1, id: 'talk', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		row('cover', 'title', { notes: '쓰는 노트' }),
		row('chart', 'chart', {
			takes: [
				{ id: 'old', name: '숨길 이름', why: '숨길 까닭', scene: 'map', sceneVersion: 1, seed: 1, props: { title: '숨길 글' }, beats: [], notes: '숨길 노트' },
				{ id: 'now', name: '쓰는 버전의 이름', use: true }
			]
		}),
		row('map', 'map@' + old)
	]
});
export const metaOf = (id: string, more: Partial<Parameters<typeof defineScene>[0]['props']> = {}) =>
	sceneMeta(defineScene({ id, version: 1, name: id, kind: 'slide', props: { title: text({ label: '제목' }), ...more } }));

export type Baked = Awaited<ReturnType<NonNullable<Parameters<typeof createWriteService>[1]['finals']>['baked']>>;
export type Cover = () => ReturnType<NonNullable<Parameters<typeof createWriteService>[1]['finals']>['cover']>;
export const picture = (text: string, type: string) => ({ type, bytes: new TextEncoder().encode(text) });
/** 구운 파일에는 어느 덱의 글로 구웠는지가 적혀 있다. */
export const page = (deck: string, more = '') => Buffer.from('<!doctype html><title>' + deck + '</title>' + more);
export const ready = (html: Buffer, more: Partial<Extract<Baked, { html: Uint8Array }>> = {}): Baked =>
	({ state: 'ready', html, sha256: sha(html), stops: 5, slides: 3, different: [], unchecked: [], placeholder: false, ...more });

export async function openFinals({ writer = true, files = {} }: { writer?: boolean; files?: Record<string, string> } = {}) {
	const repo = await fixture();
	const { root, git, head } = repo;
	const put = async (changes: Record<string, string | null>) => {
		for (const [path, content] of Object.entries(changes)) {
			if (content === null) await rm(join(root, path), { recursive: true });
			else {
				await mkdir(dirname(join(root, path)), { recursive: true });
				await writeFile(join(root, path), content);
			}
		}
	};
	const commit = async (changes: Record<string, string | null>, message = '내용') => {
		await put(changes);
		await git('add', '-A');
		await git('commit', '-qm', message);
		return head();
	};
	const scene = (id: string, label: string) => ({ [`scenes/${id}/scene.ts`]: sceneTs(id), [`scenes/${id}/Scene.svelte`]: sceneSvelte(label) });
	const old = await commit({ ...scene('chart', '그래프'), ...scene('map', '옛 지도') });
	const scenes = await commit({ ...scene('map', '새 지도'), '.gitignore': 'node_modules/\n.hub/\n.DS_Store\n' });
	const deck = talkOf(old);
	await commit({ [deckFile]: format(deck), ...files });

	const metas: SceneMetaListJson = { scenes: ['title', 'chart', 'map'].map((id) => metaOf(id)) };
	const codes = createSceneCodes(root, join(HUB, 'build/compare-scenes.js'));
	const validated: string[] = [];
	/** 후보 검사의 답과 지금 세대의 테마 */
	const checks: { valid: boolean | { interrupted: string } | Error; themes: string[] } = { valid: true, themes: ['default'] };
	const taken: Cover = async () => picture('그림', 'image/webp');
	const bake = {
		asked: [] as { id: string; deck: string; limit: number }[],
		answer: async (deck: string): Promise<Baked> => ready(page(deck)), cover: taken, covers: 0, changed: 0
	};
	const api = deckSaveApi(async () => metas, async () => metas);
	const start = () => {
		const service = createWriteService({ hubRoot: HUB, contentRoot: root }, {
			readCheckout: writer ? readCheckout : async () => null, listWorkspaces, recoveryClock: () => () => {},
			validate: async (commit) => {
				validated.push(commit);
				if (checks.valid instanceof Error) throw checks.valid;
				return checks.valid;
			},
			decks: { ...api, media: {
				hashes: committedDeckHashes, prepare: async () => ({ added: [], files: [] }), keep: async () => [],
				unusable: (commonDir, files, hashes) => unusableDeckMedia(files, hashes, HUB, { readCheckout: async () => ({ commonDir, branch: null }) })
			}, bornIn, workspaceChanged() {}, workspaceSaved() {} },
			finals: {
				baked: async (id, { deck, limit }) => {
					bake.asked.push({ id, deck, limit });
					return bake.answer(deck);
				},
				cover: async () => { bake.covers++; return bake.cover(); },
				pin: (deck) => keptDeck(deck, codes),
				reopen: (deck) => reopenedDeck(deck, codes, metas),
				blocked: async (deck) => blockedDeck({ ...deck, themes: checks.themes }, metas),
				withoutNotes: async (html) => rewriteBakedData(html, withoutNotes),
				eventRevision: () => 'arrived', changed: () => { bake.changed++; }
			},
			landing: {
				withCandidate: async (commit, use) => { await use({ commit }); return true; },
				publish: async (_, apply) => await apply() === true
			}
		}, { testResources: false });
		repo.close.push(service.close);
		return service;
	};
	let service = start();
	await service.ready;
	/** 허브를 닫은 사이 라이브에 커밋하고 다시 연다. 실험을 합치는 길은 있는 최종본을 바꾸지 못한다. */
	const restart = async (changes: Record<string, string | null>) => {
		await service.close();
		await commit(changes);
		service = start();
		await service.ready;
	};

	const send = (method: string, url: string, body: object | string | null, headers: Record<string, string> = {}) => new Request(origin + url, {
		method, headers: { origin, 'content-type': 'application/json', ...headers },
		body: body === null || typeof body === 'string' ? body : JSON.stringify(body)
	});
	/** 답과 함께, 기기의 경로와 쓰지 않는 버전의 내용이 어느 답에도 없는지 본다. */
	const answer = async (response: Response) => {
		const raw = await response.text();
		expect(raw).not.toContain(repo.dir);
		expect(raw).not.toMatch(/숨길|쓰는 버전/);
		return { status: response.status, etag: response.headers.get('etag'), body: raw ? JSON.parse(raw) : null };
	};
	const tag = async (path = deckFile) => tagOf(await readFile(join(root, path)));
	const keep = async (more: object = {}) =>
		answer(await service.finals.keep(send('POST', '/api/finals', { deck: 'talk', etag: await tag(), name: '봄 학회', ...more })));
	const change = async (method: string, id: string, body: object | null, headers: Record<string, string>) =>
		answer(await service.finals.change(send(method, '/api/finals/' + id, body, headers), { id }));
	const list = async () => {
		const response = await service.finals.list(new Request(origin + '/finals.json'));
		expect(response.headers.get('x-hub-event-revision')).toBe('arrived');
		return answer(response);
	};
	const get = async (id: string, query = '', headers: Record<string, string> = {}) =>
		service.finals.open(new Request(origin + '/finals/' + id + query, { headers }), { id });
	const cover = async (id: string, headers: Record<string, string> = {}) =>
		service.finals.cover(new Request(origin + '/finals/' + id + '/cover', { headers }), { id });
	const decks = (method: string, id: string, body: object | string | null, headers: Record<string, string>) =>
		service.decks(send(method, '/api/decks/' + id, body, headers), { id });
	const save = async (deck: object, id = 'talk') => {
		const response = await decks('PUT', id, format(deck), { 'if-match': await tag('decks/' + id + '/deck.json') });
		expect(response.status, await response.text()).toBe(204);
	};
	const create = async (id: string, body: object) => answer(await decks('POST', id, body, { 'if-none-match': '*' }));
	/** 같은 때에 덱을 저장하면 받는 답이다. 최종본의 거절이 이것과 다르면 안 된다. */
	const others = async () => {
		const { status, body } = await answer(await decks('PUT', 'talk', format(deck), { 'if-match': await tag() }));
		return { status, body };
	};
	/** 실험을 합치는 길로 라이브의 파일을 바꾼다. */
	const land = async (changes: Record<string, string | null>) => {
		await git('switch', '-qC', 'proposal');
		await commit(changes, '후보');
		await git('switch', '-q', 'main');
		const response = await service.land(send('POST', '/api/hub/land', { branch: 'proposal' }, { 'x-hub-command-version': HUB_COMMAND_VERSION }));
		expect(await answer(response)).toMatchObject({ status: 200, body: { state: 'landed' } });
	};
	const folders = async () => (await readdir(join(root, 'finals')).catch(() => [])).sort();
	const tree = async (id: string) => git('ls-tree', '-r', 'HEAD', 'finals/' + id);
	const last = async () => (await git('show', '--name-status', '--format=%s', 'HEAD')).trim().split('\n').filter(Boolean);
	const clean = async () => {
		expect(await git('status', '--porcelain')).toBe('');
		expect(existsSync(join(root, '.git/hub-write.json'))).toBe(false);
	};
	/** 최종본 하나를 보관하고 그 줄을 준다. */
	const kept = async (more: object = {}) => {
		const made = await keep(more);
		expect(made.status, JSON.stringify(made.body)).toBe(201);
		return made.body.final;
	};
	return {
		...repo, old, scenes, deck, bake, checks, validated, restart, metas, put, commit, tag, keep, kept, change, list, get, cover, decks, save, create,
		others, land, folders, tree, last, clean, answer, send,
		get service() { return service; }
	};
}
