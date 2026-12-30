import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { snapshotId } from './builder.server.ts';
import { failureKind } from './candidate-folder.server.ts';
import { extractCandidate } from './candidate-source.server.ts';
import { TrackedPath, type ManifestJson } from './generation.values.ts';
import type { GenerationsJson } from './generation.wire.ts';
import { captureSources } from './scene-source.server.ts';

export type FrozenSource = { root: string; commit: string };
export type PinnedExperiment = FrozenSource & { valid(): Promise<boolean> };
const UNAVAILABLE = '따라잡기 전의 발표를 확인할 수 없습니다. 충돌을 해결하거나 따라잡기를 중단한 뒤 다시 여세요.';

// 매체 바이트는 공용 창구가 해시로 찾는다. 큰 원본을 매번 복사하지 않는다.
const needed = (path: string) => TrackedPath.parse('content', path) !== null ||
	path.startsWith('decks/') || path.startsWith('media/derived/');

/** 같은 빌더의 세대 키만 대조한다. 충돌 중에는 설치·빌드·감시를 새로 시작하지 않는다. */
async function freeze(hubRoot: string, pin: PinnedExperiment, { id, pins }: ManifestJson, bake: string) {
	const dir = await mkdtemp(join(await realpath(tmpdir()), 'ph-workspace-read-'));
	const close = () => rm(dir, { recursive: true, force: true });
	try {
		const root = join(dir, 'fixed');
		if (await extractCandidate(pin.root, pin.commit, root, false, needed)) {
			const snapshot = await captureSources(dir, hubRoot, root, []);
			if ('files' in snapshot && await snapshotId({ hubRoot, snapshot }, bake, pins) === id) return { root, close };
		}
	} catch (cause) {
		// 파일·객체를 확인하지 못해도 작업 사본을 대신 읽지 않는다.
		console.warn('따라잡기 전의 발표를 꺼내지 못했습니다.', failureKind(cause));
	}
	await close();
	return null;
}

/** 세대 풀의 한 자리에서만 사본 하나를 공유한다. 보류 전 읽기와 사본 회수 전 읽기가 끝날 때까지 기다린다. */
export function createWorkspaceRead(hubRoot: string, contentRoot: string) {
	const readers = new Set<Promise<unknown>>();
	let source: PinnedExperiment | undefined;
	let copy: ReturnType<typeof freeze> | undefined;

	async function frozen(current: GenerationsJson) {
		const pin = source;
		const manifest = current.generation?.manifest;
		// 충돌 중에는 빌더를 다시 돌리지 않는다. 고정한 세대의 굽기 코드 서명으로 원본을 대조한다.
		if (!pin || !manifest?.signatures || !await pin.valid().catch(() => false)) error(503, UNAVAILABLE);
		const fixed = await (copy ??= freeze(hubRoot, pin, manifest, manifest.signatures.bake));
		if (!fixed || !await pin.valid().catch(() => false)) error(503, UNAVAILABLE);
		return { root: fixed.root, from: { root: pin.root, commit: pin.commit } };
	}

	return {
		async read<T>(current: GenerationsJson, paused: boolean, use: (root: string, frozen?: FrozenSource) => Promise<T>) {
			const work = paused ? frozen(current).then(({ root, from }) => use(root, from)) : Promise.resolve(contentRoot).then(use);
			readers.add(work);
			try {
				return await work;
			} finally {
				readers.delete(work);
			}
		},
		async pause(pin?: PinnedExperiment) {
			if (pin?.root === contentRoot) source = pin;
			await Promise.allSettled(readers);
		},
		async release() {
			source = undefined;
			await Promise.allSettled(readers);
			await (await copy)?.close();
			copy = undefined;
		}
	};
}
