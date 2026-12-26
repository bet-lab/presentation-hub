/** 기기의 공용 Git 폴더 아래 매체만 다룬다. 원격 저장소 포트에는 삭제 연산이 없다. */
import { createHash } from 'node:crypto';
import { constants, lstatSync, readdirSync, realpathSync, unlinkSync, type BigIntStats } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { readDocumentFile } from './document.server.ts';
import { deviceMediaDir, objectFile, objectsDir, tmpDir } from './homes.server.ts';
import { ABANDONED_MS, isTemporary, sweepTemporaries } from './leftover.server.ts';
import { FORMAT_HEAD_BYTES, readFormat } from './media-format.wire.ts';
import { MediaType } from './media-hash.values.ts';
import { heldMedia, removeUnopened } from './open-media.server.ts';
import { openDeviceMediaStore } from './store-folder.server.ts';
import { storeHash } from './store.server.ts';

type Live = { root: string; commonDir: string; branch: string };
type Review = (ready: () => void) => Promise<{ keep: string[]; finish(): Promise<() => void> }>;
type Candidate = { path: string; name: string; sha256: string; stat: BigIntStats; check: () => void };
const changed = () => new Error('정리할 파일이 달라졌습니다.');

/** 없는 폴더도 처음과 같아야 한다. 경로가 같은 새 폴더와 상위 심볼릭 링크를 모두 거절한다. */
function pin(dir: string): () => void {
	const first = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
	const check = () => {
		const now = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
		if (now?.dev !== first?.dev || now?.ino !== first?.ino || now?.birthtimeNs !== first?.birthtimeNs ||
			(now && (!now.isDirectory() || realpathSync.native(dir) !== dir))) throw changed();
	};
	check();
	return check;
}

function same(first: BigIntStats, now: BigIntStats) {
	if (!now.isFile() || now.nlink !== 1n || now.dev !== first.dev || now.ino !== first.ino ||
		now.size !== first.size || now.ctimeNs !== first.ctimeNs || now.mtimeNs !== first.mtimeNs) throw changed();
}

/** 이름만 같은 파일은 관리 대상으로 보지 않는다. 큰 영상도 한 번에 메모리에 올리지 않는다. */
async function managed(candidate: Candidate): Promise<boolean> {
	candidate.check();
	const file = await open(candidate.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		same(candidate.stat, await file.stat({ bigint: true }));
		const hash = createHash('sha256');
		const chunk = Buffer.alloc(256 * 1024);
		let size = 0;
		while (size < Number(candidate.stat.size)) {
			const { bytesRead } = await file.read(chunk);
			if (!bytesRead || size + bytesRead > Number(candidate.stat.size)) throw changed();
			if (!size && !(readFormat(chunk.subarray(0, Math.min(bytesRead, FORMAT_HEAD_BYTES))) instanceof MediaType)) {
				const document = await readDocumentFile(file, storeHash(candidate.sha256));
				same(candidate.stat, await file.stat({ bigint: true }));
				return document !== null;
			}
			hash.update(chunk.subarray(0, bytesRead));
			size += bytesRead;
		}
		same(candidate.stat, await file.stat({ bigint: true }));
		return size > 0 && hash.digest('hex') === candidate.sha256;
	} finally {
		await file.close();
	}
}

/** 남은 임시 파일이 스스로 풀리는 것인지, 사용자가 옮겨야 하는 것인지 가른다. */
function leftover(tmp: string, name: string): string {
	const path = join(tmp, name);
	const waits = isTemporary(name) && lstatSync(path, { throwIfNoEntry: false })?.nlink === 1;
	return (waits ? '넣거나 받는 중인 그림·영상이 있습니다. 하루 동안 바뀌지 않으면 허브가 치웁니다.' :
		'그림·영상의 임시 폴더에 허브가 확인할 수 없는 파일이 있습니다. 필요한 파일이면 다른 곳으로 옮기고 아니면 삭제하세요.') + ' ' + path;
}

/** 쓰기 큐 안에서 기기 목록을 고정하고, 참조 판정과 파일 검증까지 끝난 뒤에만 보관 ref를 만료시킨다. */
export function cleanupDeviceMedia(
	live: Live, before: number, review: Review, held: (reason?: string) => void = () => {}
): Promise<string[]> {
	return writeInTurn(async () => {
		const deleted: string[] = [];
		try {
			const { root, commonDir, branch } = live;
			if (branch !== 'main' || !Number.isSafeInteger(before) || before <= 0) return [];
			const home = deviceMediaDir(commonDir);
			const objects = objectsDir(home);
			const tmp = tmpDir(home);
			const checks = [root, commonDir, dirname(home), home, objects, tmp].map(pin);
			const ready = () => {
				for (const check of checks) check();
				const [name] = lstatSync(tmp, { throwIfNoEntry: false }) ? readdirSync(tmp) : [];
				if (name === undefined) return;
				held(leftover(tmp, name));
				throw changed();
			};
			for (const check of checks) check();
			const store = await openDeviceMediaStore(root, async () => {
				if (await gitText(root, ['symbolic-ref', 'HEAD']) !== 'refs/heads/main') throw changed();
				return { commonDir, branch };
			});
			// 목록을 읽는 동안 끊긴 게시가 끝난다. 게시하지 못한 임시 파일은 보관 기한과 하루 가운데 먼저 닿는 쪽으로 치운다.
			const names = await store.list();
			await sweepTemporaries(tmp, Math.max(before, Date.now() - ABANDONED_MS));
			ready();
			const candidates: Candidate[] = [];
			for (const sha256 of names) {
				const hash = storeHash(sha256);
				const path = objectFile(objects, hash);
				const shard = pin(dirname(path));
				const stat = lstatSync(path, { bigint: true });
				if (!stat.isFile() || stat.nlink !== 1n) throw changed();
				if (stat.mtimeNs < 0n || stat.mtimeNs >= BigInt(before) * 1_000_000n) continue;
				candidates.push({
					path, name: 'objects/' + hash.head + '/' + hash.hex, sha256, stat,
					check() {
						ready();
						shard();
						same(stat, lstatSync(path, { bigint: true }));
					}
				});
			}
			const { keep, finish } = await review(ready);
			const protectedHashes = new Set([...keep.map((hash) => storeHash(hash).hex), ...heldMedia(home, before)]);
			const remove: Candidate[] = [];
			for (const candidate of candidates) {
				if (!protectedHashes.has(candidate.sha256) && await managed(candidate)) remove.push(candidate);
			}
			for (const candidate of remove) candidate.check();
			const confirm = await finish();
			if (!lstatSync(home, { throwIfNoEntry: false })) return deleted;
			// 참조와 바이트를 확인하는 사이에 이 허브나 다른 허브가 연 문서도 지킨다.
			removeUnopened(home, before, (opened) => {
				for (const candidate of remove) {
					if (opened.has(candidate.sha256)) continue;
					confirm();
					candidate.check();
					unlinkSync(candidate.path);
					deleted.push(candidate.name);
				}
			});
		} catch {
			// 정리하지 않은 것과 아직 확인할 수 없는 것은 다음 회차에 다시 판정한다.
			held();
		}
		return deleted;
	});
}
