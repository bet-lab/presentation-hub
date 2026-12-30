/** 비교·승인·돌려보내기 시험이 함께 쓰는 라이브와 실험이다. Git과 쓰기 차례는 실제이고, 세대를 읽는 자리와 합칠 때의 검사만 시험이 정한다. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import { libraryApi } from '../../src/apps/hub-server/library-api.server.ts';
import { requestApi } from '../../src/apps/requests.server.ts';
import {
	commandCheckout, createWriteService, HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, HUB_EXPERIMENT_PATH, HUB_LAND_PATH
} from '../../src/slices/content-landing/index.server.ts';
import { deckReviewApi, deckSaveApi, keepFormerLooks, type DrawnPairJson, type SegmentJson } from '../../src/slices/deck-editing/index.server.ts';
import { createSceneCodes } from '../../src/slices/stage-build/index.server.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { book, fixture, format, path } from './deck-save-fixture.ts';

const origin = 'http://127.0.0.1:3679';
export const name = 'paper';
export const segment = (id: string, title = id, more: object = {}): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
export const deck = (...segments: SegmentJson[]) => ({ ...book, segments });
type Note = { deck: string; segment: string; beat: number | null; text: string };

/** 라이브에 세 구간짜리 덱을 두고 파일 편집자가 맡은 실험을 연다. writer가 false면 읽기 전용 허브다. */
export async function openChanges(
	first: object = deck(segment('a'), segment('b'), segment('c')), files: Record<string, string> = {}, writer = true, includeSetup = false
) {
	const { root, git, dir, close } = await fixture();
	const put = async (base: string, changes: Record<string, string>) => {
		for (const [file, bytes] of Object.entries(changes)) {
			await mkdir(dirname(join(base, file)), { recursive: true });
			await writeFile(join(base, file), bytes);
		}
	};
	const commitLive = async (changes: Record<string, string>) => {
		await put(root, changes);
		await git('add', '-A');
		await git('commit', '-qm', '라이브 저장');
	};
	const other = { ...book, id: 'article', segments: [segment('z', '글', { scene: 'quote' })] };
	await commitLive({ [path]: format(first), 'decks/article/deck.json': format(other), ...files });

	const build = {
		failed: false, broken: false, settled: true, built: { now: 'gen-live', next: 'gen-paper' },
		uses: {} as Record<string, string[]>, asked: [] as string[][]
	};
	/** 커밋을 읽는 화면에 알린 실험의 이름이다. */
	const saves: string[] = [];
	const checked: string[] = [];
	const validated: string[] = [];
	const notices: { deck: string | null; id: string }[] = [];
	/** 최종본의 목록을 다시 읽으라고 알린 횟수다. */
	const finals = { changed: 0 };
	const landing = {
		ok: true, during: async () => {}, after: async () => {}, external: false,
		/** 발표를 다시 연 횟수다. */
		published: 0,
		/** 검사에서 떨어뜨릴 커밋이다. */
		refuses: async (commit: string) => !commit,
		/** 떨어뜨릴 때 까닭이 가리키는 덱이다. 비면 덱과 무관한 실패다. */
		blames: ['book'] as (string | null)[],
		/** 검사한 세대가 짓지 못한 묶은 장면이다. */
		failedPins: [] as { name: string; message: string }[]
	};
	/** 그려서 견주기를 청한 구간과, 앞뒤가 같다고 답할 구간이다. */
	const pictures = { asked: [] as string[], same: [] as string[] };
	const codes = {
		...createSceneCodes(root, join(HUB, 'build/compare-scenes.js')),
		samePictures: async (_: string, pairs: readonly DrawnPairJson[]) => pairs.map(({ segment }) => {
			pictures.asked.push(segment);
			return pictures.same.includes(segment);
		})
	};
	const metas = async () => ({ scenes: [] });
	const writes = createWriteService<{ commit: string; failedPins: { name: string; message: string }[] }>({ hubRoot: HUB, contentRoot: root }, {
		readCheckout: writer ? readCheckout : async () => null, listWorkspaces,
		validate: async (commit) => {
			validated.push(commit);
			return true;
		},
		library: { ...libraryApi, eventRevision: () => '', workspaceEventRevision: () => undefined, changed() {}, workspaceChanged() {} },
		decks: { ...deckSaveApi(metas, metas), workspaceChanged() {}, workspaceSaved: (name) => { saves.push(name); } },
		requests: {
			...requestApi(HUB), changed() {}, workspaceListChanged() {}, workspaceChanged: (_, target) => { notices.push(target); }
		},
		finals: {
			baked: async () => ({ state: 'checking' }), cover: async () => null,
			pin: async () => ({ ok: false, message: '' }), reopen: async () => ({ ok: false, issues: [], message: '' }), blocked: async () => null,
			withoutNotes: async () => null, eventRevision: () => '', changed: () => { finals.changed++; }
		},
		review: {
			...deckReviewApi(metas),
			build: async (_, paths) => {
				build.asked.push([...paths]);
				if (build.broken) throw new Error('세대를 열지 못했습니다.');
				return { failed: build.failed, settled: build.settled, built: build.built, scenes: paths.map((path) => build.uses[path] ?? null) };
			}
		},
		experiments: {
			delayMs: 120_000, prepare: async () => true, authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
			builds: { pause: async () => {}, resume: async () => {}, errors: async () => [] }
		},
		landing: {
			withCandidate: async (commit, use, _, report) => {
				checked.push(commit);
				if (!landing.ok || await landing.refuses(commit)) {
					if (landing.blames.length) for (const id of landing.blames) report?.('덱 book · 1번 「a」 · 읽지 못했다', id);
					else report?.('[compile] card');
					return false;
				}
				await landing.during();
				await use({ commit, failedPins: landing.failedPins });
				return true;
			},
			publish: async (_, apply) => {
				landing.published++;
				const done = await apply();
				await landing.after();
				return landing.external ? 'external' : done === true;
			},
			keepLooks: (landed) => keepFormerLooks(landed, codes)
		}
	}, { testResources: false, localOrigin: origin });
	close.push(writes.close);

	const work = join(root + '.workspaces', name);
	const trial = gitIn(work);
	const send = async (path: string, handle: (request: Request) => Promise<Response>, body: object) => {
		const response = await handle(new Request(origin + path, {
			method: 'POST', body: JSON.stringify(body),
			headers: { origin, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION }
		}));
		return { status: response.status, body: await response.json() };
	};
	const local = (body: object) => send(HUB_EXPERIMENT_PATH, writes.experiment, body);
	if (writer) {
		expect(await local({ action: 'try', name })).toMatchObject({ status: 200 });
		// 실험을 처음 열 때 생기는 준비 커밋은 비교에 섞이지 않게 라이브에도 둔다.
		if (!includeSetup) await git('merge', '-q', '--ff-only', name);
	}
	/** 작업 사본에서 부르는 hub 명령과 같은 요청이다. */
	const command = async (action: string, args: object = {}) => {
		const found = await commandCheckout(work, process.env);
		return local({ action, branch: name, checkout: found?.checkout, ...args });
	};
	/** 작업 사본에서 부르는 hub land와 같은 요청이다. */
	const land = async () => {
		const found = await commandCheckout(work, process.env);
		return send(HUB_LAND_PATH, writes.land, { branch: name, checkout: found?.checkout });
	};
	const edit = async (changes: Record<string, string>) => {
		await put(work, changes);
		const saved = await command('save');
		expect(saved, JSON.stringify(saved.body)).toMatchObject({ status: 200 });
	};
	/** 응답과 오류 어디에도 기기의 경로를 싣지 않는다. */
	const answer = async (response: Response) => {
		const raw = await response.text();
		expect(raw).not.toContain(dir);
		return { status: response.status, body: JSON.parse(raw) };
	};
	const changes = async (status = 200, workspace = name) => {
		const found = await answer(await writes.changes(new Request(origin + '/api/w/' + workspace + '/changes'), { name: workspace }));
		expect(found.status, JSON.stringify(found.body)).toBe(status);
		return found.body;
	};
	const post = async (action: string, tag: string, args: object = {}) =>
		answer(await writes.browserExperiments(new Request(origin + '/api/experiments', {
			method: 'POST', headers: { origin, 'content-type': 'application/json', 'if-match': tag }, body: JSON.stringify({ action, name, ...args })
		})));
	const back = async (notes: Note[] | string, headers: Record<string, string> = {}, workspace = name) =>
		answer(await writes.returnChanges(new Request(origin + '/api/w/' + workspace + '/changes/return', {
			method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers },
			body: typeof notes === 'string' ? notes : JSON.stringify({ notes })
		}), { name: workspace }));
	const tip = async (at = trial) => (await at('rev-parse', 'HEAD')).trim();
	const requests = async (id = 'book') => {
		const folder = join(work, 'decks', id, 'requests');
		const names = await readdir(folder).catch(() => []);
		return Promise.all(names.map(async (file) => JSON.parse(await readFile(join(folder, file), 'utf8'))));
	};
	return {
		root, work, git, trial, dir, writes, build, saves, checked, validated, notices, finals, landing, pictures,
		put, commitLive, command, land, edit, changes, post, back, tip, requests
	};
}
