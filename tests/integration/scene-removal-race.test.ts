/** 장면 삭제를 확정하는 동안 저장을 기다리지 않는 발표가 열리는 때를, 실제 Git 저장소와 발표 사본으로 저장의 단계마다 일으킨다. */
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { openWriteTransaction, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { createResourceAccess } from '../../src/slices/content-landing/resource-access.server.ts';
import { createSceneRemoval } from '../../src/slices/content-landing/scene-removal.server.ts';
import { createPresentCopies } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { book, fixture, format } from './deck-save-fixture.ts';

/** 후보를 검사하는 때, 후보를 확인한 뒤, 브랜치를 옮기기 바로 앞이다. */
type Step = 'check' | 'candidate' | 'recorded';
const IDS = ['kept', 'lone'];
const users = '저장 전에 연 발표 「글」';
const origin = 'http://127.0.0.1';
const copyOf = (scene: string) => ({ text: format({ ...book, id: 'talk', title: '글', segments: [{ ...book.segments[0], scene }] }), originals: [] });

/** 후보의 빌드와 장면 목록만 대역이고, 발표 사본을 적는 길과 커밋과 파일을 바꾸는 길은 서버의 것이다. slow는 사본을 적는 데 더 걸리는 시간이다. */
async function removing(slow = 0) {
	const repo = await fixture();
	for (const id of IDS) {
		await mkdir(join(repo.root, 'scenes', id), { recursive: true });
		await writeFile(join(repo.root, 'scenes', id, 'scene.ts'), sceneTs(id));
		await writeFile(join(repo.root, 'scenes', id, 'Scene.svelte'), sceneSvelte(id));
	}
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '장면');
	const live = await inWriteQueue(() => prepareWriter({ contentRoot: repo.root, hubRoot: HUB }, { readCheckout }));
	if ('message' in live) throw new Error(live.message);
	const presents = createPresentCopies({
		dataDir: join(repo.root, '../data'), contentRoot: repo.root,
		folder: async (path) => {
			await delay(slow);
			await mkdir(path, { recursive: true });
			return path;
		}
	});
	let plan: { at: Step; present: () => void } | null = null;
	const meet = async (step: string) => {
		if (plan?.at !== step) return;
		plan.present();
		plan = null;
		// 발표가 막히지 않는다면 사본을 다 적고도 남는 시간이다.
		if (!slow) await delay(100);
	};
	const tx = await openWriteTransaction(live, meet);
	const access = createResourceAccess({
		contentRoot: repo.root, localOrigin: origin, openingWriter: Promise.resolve({ tx, writer: live }), inspectWriter: async () => live,
		interrupted: () => false, busy: () => false, clean: () => true, authorize: (apply) => inWriteQueue(() => apply(tx, live)),
		validate: async () => {
			await meet('check');
			return true;
		},
		complete: (_, { problem }) => new Response(problem, { status: problem ? 409 : 200 })
	});
	const row = (id: string) => ({ id, name: id });
	const { list, change } = createSceneRemoval(access, {
		pause: presents.pause, resume: presents.resume, listed: async () => IDS, eventRevision: () => 'before',
		unused: async () => {
			const shown = (await presents.decks()).map(({ bytes }) => String(JSON.parse(Buffer.from(bytes).toString()).segments[0].scene));
			return {
				ok: true, scenes: IDS.filter((id) => !shown.includes(id)).map((id) => ({ ...row(id), with: [] })),
				used: IDS.filter((id) => shown.includes(id)).map((id) => ({ ...row(id), users }))
			};
		}
	});
	const { scenes }: { scenes: { id: string; tag: string }[] } = await (await list(new Request(origin + '/api/scenes/unused'))).json();
	return {
		...repo, initial: await repo.head(), presents,
		/** lone을 지우다가 정한 단계에서 그 장면으로 발표를 연다. opened는 발표가 열린 때의 HEAD다. */
		remove: async (at: Step, scene: string) => {
			const opened = Promise.withResolvers<string>();
			plan = { at, present: () => { presents.keep({ id: 'talk' }, copyOf(scene)).then(repo.head).then(opened.resolve, opened.reject); } };
			const response = await change(new Request(origin + '/api/scenes/removals', {
				method: 'POST', body: JSON.stringify({ remove: [{ id: 'lone', tag: scenes.find(({ id }) => id === 'lone')?.tag }] }),
				headers: { origin, 'content-type': 'application/json' }
			}));
			expect(plan, '정한 단계에 이르지 않았다').toBeNull();
			return { answer: [response.status, await response.json()], opened: await opened.promise };
		},
		left: () => IDS.filter((id) => existsSync(join(repo.root, 'scenes', id, 'scene.ts')))
	};
}

it.each([0, 200])('후보를 검사하는 동안 그 장면으로 발표를 열면 브랜치도 파일도 그대로 두고 쓰는 곳을 알린다 (사본을 적는 데 %dms)', async (slow) => {
	const { root, git, head, initial, remove, left, presents } = await removing(slow);
	expect((await remove('check', 'lone')).answer).toEqual([409, {
		message: `쓰는 곳이 있어 삭제하지 않았습니다. 「lone」(${users})`, used: [{ id: 'lone', name: 'lone', users }]
	}]);
	expect([await head(), await git('status', '--porcelain'), left()]).toEqual([initial, '', IDS]);
	expect(existsSync(join(root, '.git/hub-write.json'))).toBe(false);
	// 거절한 뒤에도 발표는 계속 열린다.
	await presents.keep({ id: 'talk' }, copyOf('kept'));
});

it.each<Step>(['candidate', 'recorded'])('다시 센 뒤(%s)에 여는 발표는 삭제를 마칠 때까지 기다렸다가 열린다', async (at) => {
	const { root, head, initial, remove, presents } = await removing();
	const { answer, opened } = await remove(at, 'lone');
	expect(answer).toEqual([200, { commit: await head() }]);
	// 삭제보다 먼저 열린 발표가 없으므로, 이미 열린 발표의 장면이 뒤늦게 사라지지 않는다.
	expect(opened).toBe(await head());
	expect(opened).not.toBe(initial);
	expect(await readdir(join(root, 'scenes'))).toEqual(['kept']);
	expect(await presents.decks()).toHaveLength(1);
});

it('검사하는 동안 다른 장면으로 연 발표는 삭제를 막지 않는다', async () => {
	const { head, remove, left } = await removing();
	expect((await remove('check', 'kept')).answer).toEqual([200, { commit: await head() }]);
	expect(left()).toEqual(['kept']);
});
