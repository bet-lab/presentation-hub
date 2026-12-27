/** 장면 삭제를 확정하는 동안 저장을 기다리지 않는 발표가 열리는 때를, 실제 Git 저장소에서 저장의 단계마다 일으킨다. */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { openWriteTransaction, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { createResourceAccess } from '../../src/slices/content-landing/resource-access.server.ts';
import { createSceneRemoval } from '../../src/slices/content-landing/scene-removal.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { fixture } from './deck-save-fixture.ts';

type Step = 'check' | 'candidate' | 'recorded';
const IDS = ['kept', 'lone'];
const users = '저장 전에 연 발표 「글」';
const origin = 'http://127.0.0.1';

/** 후보의 빌드와 장면 목록만 대역이고, 커밋과 파일을 바꾸는 길은 서버의 것이다. 정한 단계에 이르면 그 장면으로 발표를 한 번 연다. */
async function removing() {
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
	const shown = new Set<string>();
	let opened = 0;
	let plan: { at: Step; scene: string } | null = null;
	const meet = (step: string) => {
		if (plan?.at !== step) return;
		shown.add(plan.scene);
		opened++;
		plan = null;
	};
	const tx = await openWriteTransaction(live, async (step) => { meet(step); });
	const access = createResourceAccess({
		contentRoot: repo.root, localOrigin: origin, openingWriter: Promise.resolve({ tx, writer: live }), inspectWriter: async () => live,
		interrupted: () => false, busy: () => false, clean: () => true, authorize: (apply) => inWriteQueue(() => apply(tx, live)),
		validate: async () => {
			meet('check');
			return true;
		},
		complete: (_, { problem }) => new Response(problem, { status: problem ? 409 : 200 })
	});
	const row = (id: string) => ({ id, name: id });
	const { list, change } = createSceneRemoval(access, {
		listed: async () => IDS, opened: () => opened,
		unused: async () => ({
			ok: true, scenes: IDS.filter((id) => !shown.has(id)).map((id) => ({ ...row(id), with: [] })),
			used: IDS.filter((id) => shown.has(id)).map((id) => ({ ...row(id), users }))
		})
	});
	const { scenes }: { scenes: { id: string; tag: string }[] } = await (await list(new Request(origin + '/api/scenes/unused'))).json();
	return {
		...repo, initial: await repo.head(),
		remove: async (id: string, during: { at: Step; scene: string }) => {
			plan = during;
			const tag = scenes.find((scene) => scene.id === id)?.tag;
			const response = await change(new Request(origin + '/api/scenes/removals', {
				method: 'POST', body: JSON.stringify({ remove: [{ id, tag }] }), headers: { origin, 'content-type': 'application/json' }
			}));
			expect(plan, '정한 단계에 이르지 않았다').toBeNull();
			return [response.status, await response.json()];
		}
	};
}

it.each<Step>(['check', 'candidate', 'recorded'])('%s 단계에서 그 장면으로 발표를 열면 브랜치도 파일도 그대로 두고 쓰는 곳을 알린다', async (at) => {
	const { root, git, head, initial, remove } = await removing();
	expect(await remove('lone', { at, scene: 'lone' })).toEqual([409, {
		message: `쓰는 곳이 있어 삭제하지 않았습니다. 「lone」(${users})`, used: [{ id: 'lone', name: 'lone', users }]
	}]);
	expect(await head()).toBe(initial);
	expect(await git('status', '--porcelain')).toBe('');
	expect(existsSync(join(root, 'scenes/lone/scene.ts'))).toBe(true);
	expect(existsSync(join(root, '.git/hub-write.json'))).toBe(false);
});

it('다른 장면으로 연 발표는 삭제를 막지 않는다. 확정하기 바로 앞에 열려 다시 셀 틈이 없었으면 다시 삭제해 달라고 한다', async () => {
	const { root, head, initial, remove } = await removing();
	for (const at of ['candidate', 'recorded'] as const) {
		expect(await remove('lone', { at, scene: 'kept' })).toEqual([409, { message: '삭제하는 동안 다른 발표가 열려 삭제하지 않았습니다. 다시 삭제해 주세요.' }]);
		expect(await head()).toBe(initial);
	}
	expect(await remove('lone', { at: 'check', scene: 'kept' })).toEqual([200, { commit: await head() }]);
	expect(await head()).not.toBe(initial);
	expect([existsSync(join(root, 'scenes/lone')), existsSync(join(root, 'scenes/kept/scene.ts'))]).toEqual([false, true]);
});
