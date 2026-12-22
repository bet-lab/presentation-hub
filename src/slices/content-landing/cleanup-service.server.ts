/** 정리 후보를 직접 고르지 않는다. 같은 쓰기 차례에서 기기와 모든 작업 사본의 보호 경로를 모은다. */
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { bindCheckout, checkAnchor } from './checkout.server.ts';
import { createCleanupHistory } from './cleanup-history.server.ts';
import { cleanupMediaAndRefs, type CleanupMediaPorts } from './cleanup-refs.server.ts';
import { createCleanupSchedule, type CleanupRunResult, type CleanupSchedulePorts } from './cleanup-schedule.server.ts';
import { protectedDropRefs, readDropArchive } from './drop.server.ts';
import { experimentRegistrations } from './experiment-owner.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import { catchupActive } from './catchup.server.ts';
import type { CleanupEntry } from './sync-status.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Roots = { hubRoot: string; contentRoot: string };
export type CleanupOptions = Pick<CleanupMediaPorts, 'plan' | 'cleanupDeviceMedia'> &
	Pick<CleanupSchedulePorts, 'intervalMs' | 'retentionMs' | 'clock' | 'now'> & {
		dataDir: string;
		cachePath: string;
		cacheDir: string;
		mediaFolder?: string;
		sourcePaths(contentRoot: string): Promise<string[]>;
		cleanupGenerations(input: {
			cacheDir: string; cachePath: string; protectedPaths: readonly string[]; now: () => number; retentionMs: number;
		}): Promise<{ entries: { category: 'generation' | 'cache'; name: string; deletedAt: string }[]; skipped: boolean }>;
	};

const within = (base: string, path: string) => {
	const rel = relative(base.normalize('NFC').toLowerCase(), path.normalize('NFC').toLowerCase());
	return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};

/** 아직 없는 폴더는 기존 조상까지만 확인한다. 끊긴 링크나 읽기 실패는 별도 경로라는 근거가 아니다. */
function physical(path: string): string {
	if (!isAbsolute(path)) throw new Error('보관 위치를 확인할 수 없습니다.');
	if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync.native(path);
	return join(physical(dirname(path)), basename(path));
}

/** 잘못 설정한 원격 폴더나 기기별 상태가 관리 실험과 함께 이동·삭제되는 것도 막는다. */
export function separateStorage(live: WriterCheckout, roots: Roots, options?: CleanupOptions) {
	if (!options) return true;
	try {
		const sources = [roots.hubRoot, live.root, live.commonDir, live.root + '.workspaces'].map(physical);
		for (const folder of [options.mediaFolder, options.dataDir, options.cacheDir]) {
			if (!folder) continue;
			const path = physical(folder);
			if (sources.some((root) => within(root, path) || within(path, root))) return false;
			sources.push(path);
		}
		return physical(options.cachePath) === options.cacheDir;
	} catch {
		return false;
	}
}

/** Git에 등록된 수동 작업 사본도 포함한다. 감시 중이거나 허브에서 열 수 있는 이름으로 한정하지 않는다. */
async function sources(live: WriterCheckout, options: CleanupOptions) {
	const site = await bindCheckout(live);
	const paths = new Set([live.commonDir, live.root + '.workspaces', options.dataDir]);
	if (options.mediaFolder) paths.add(options.mediaFolder);
	const rows = await experimentRegistrations(site);
	for (const { path, branch } of [{ path: live.root, branch: live.branch }, ...rows]) {
		if (!branch) return null;
		const work = await bindCheckout({ root: path, branch, commonDir: live.commonDir });
		if (mediaPending(work) || catchupActive(work) ||
			lstatSync(join(work.gitDir, 'hub-write.json'), { throwIfNoEntry: false })) return null;
		paths.add(path);
		for (const source of await options.sourcePaths(path)) paths.add(source);
	}
	checkAnchor(site);
	return [...paths];
}

/** 타이머와 명시 실행 모두 이 함수만 거친다. 삭제 이력을 먼저 남긴 뒤 다음 종류를 정리한다. */
export function createCleanupService(
	roots: Roots, options: CleanupOptions,
	inTurn: (work: (live: WriterCheckout) => Promise<CleanupRunResult>) => Promise<CleanupRunResult>
) {
	const { dataDir, cachePath, cacheDir, intervalMs, retentionMs, now = Date.now, clock, mediaFolder } = options;
	const protectedPaths = [roots.hubRoot, roots.contentRoot, roots.contentRoot + '.workspaces', cachePath, cacheDir];
	if (mediaFolder) protectedPaths.push(mediaFolder);
	const history = createCleanupHistory({ dataDir, protectedPaths });
	/** 회차 시작 시각은 기한 판정에만 쓴다. 각 단계에서 성공을 확인한 뒤 한 번 찍고 저장 재시도에도 유지한다. */
	function confirmed(entries: readonly CleanupEntry[]) {
		if (!entries.length) return entries;
		const deletedAt = new Date(now()).toISOString();
		return entries.map((entry) => ({ ...entry, deletedAt }));
	}
	const schedule = createCleanupSchedule({
		enabled: true, history, intervalMs, retentionMs, now, clock,
		run: (time, keep, record) => inTurn(async (live) => {
			if (!separateStorage(live, roots, options) || protectedDropRefs(live).size) return null;
			const protectedPaths = await sources(live, options);
			if (!protectedPaths) return null;
			const timing = { now: () => time, retentionMs: keep };
			const removed = await cleanupMediaAndRefs(live, {
				plan: options.plan, cleanupDeviceMedia: options.cleanupDeviceMedia, readDropArchive,
				protectedDropRefs: (current) => {
					if (!separateStorage(current, roots, options)) throw new Error('보관 위치가 바뀌었습니다.');
					return protectedDropRefs(current);
				}
			}, timing);
			if (!await record(confirmed(removed)) || !separateStorage(live, roots, options) || protectedDropRefs(live).size) return null;
			const result = await options.cleanupGenerations({ cacheDir, cachePath, protectedPaths, ...timing });
			return { ...result, entries: confirmed(result.entries) };
		}),
		onFailure: () => console.error('자동 정리와 삭제 이력의 저장 상태를 확인하세요.')
	});
	return { ...schedule, read: history.read };
}
