/** 라이브 쓰기를 멈추는 Git 잠금과 중단 기록을 읽기만 한다. 잠금을 풀거나 기록을 해석하지 않는다. */
import { lstatSync, readdirSync, readFileSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { mediaPending } from './experiment-media-files.server.ts';
import { staysLocked } from './index-lock.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

/** 연결 워크트리의 인덱스는 개별 폴더에, 브랜치의 잠금은 공용 폴더에 있다. */
function findLock(writer: WriterCheckout): { stat: Stats; message: string } | undefined {
	for (const [path, message] of [
		[join(writer.gitDir, 'index.lock'), 'Git 인덱스가 잠겨 있습니다(index.lock). 잠금 파일을 삭제하지 말고 Git 작업이 끝난 뒤 다시 확인하세요.'],
		[join(writer.commonDir, 'refs/heads/main.lock'), '라이브 브랜치가 잠겨 있습니다(main.lock). 잠금 파일을 삭제하지 말고 Git 작업이 끝난 뒤 다시 확인하세요.']
	]) {
		const stat = lstatSync(path, { throwIfNoEntry: false });
		if (stat) return { stat, message };
	}
}

const unreadable = 'Git 잠금을 확인할 수 없습니다. 내용 폴더의 .git을 읽을 권한이 있는지 확인한 뒤 다시 확인하세요.';

export function lockMessage(writer: WriterCheckout | undefined): string | undefined {
	if (!writer) return;
	try {
		return findLock(writer)?.message;
	} catch {
		return unreadable;
	}
}

/** 조회만 하는 Git이 잠깐 잡은 잠금은 멈춘 까닭이 아니다. 기다려도 남는 잠금만 알린다. */
export async function standingLock(writer: WriterCheckout | undefined): Promise<string | undefined> {
	if (!writer) return;
	try {
		let message: string | undefined;
		return await staysLocked(() => {
			const lock = findLock(writer);
			message = lock?.message;
			return lock?.stat;
		}) ? message : undefined;
	} catch {
		return unreadable;
	}
}

/** 중단 뒤 훅 설정이 달라지면 복구 권한도 사라진다. 그때는 기록의 유무만 보고, 기록을 해석하거나 고치지 않는다. */
export async function pendingRecord(root: string): Promise<boolean> {
	// 상위 리포에 든 일반 폴더(기본 예제 등)는 상위 리포의 중단 기록을 공유하지 않는다.
	const marker = lstatSync(join(root, '.git'), { throwIfNoEntry: false });
	if (!marker) return false;
	if (!marker.isFile() && !marker.isDirectory()) return true;
	const gitDir = await gitText(root, ['rev-parse', '--absolute-git-dir']);
	// 버리기는 브랜치를 옮기지 않아 복구 폴더만 남을 수 있다. 깨진 링크도 중단 흔적으로 본다.
	return ['hub-write.json', 'hub-restore'].some((name) => lstatSync(join(gitDir, name), { throwIfNoEntry: false }));
}

/** 편집을 기다리는 따라잡기는 사용자가 마친다. 읽지 못한 기록도 끊긴 것으로 본다. */
function editing(file: string): boolean {
	try {
		const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
		const record = parsed && typeof parsed === 'object' && 'record' in parsed && parsed.record;
		return !!record && typeof record === 'object' && 'step' in record && record.step === 'edit';
	} catch {
		return false;
	}
}

/** 한 워크트리에 끊긴 쓰기가 남긴 기록이다. 매체 추가와 참고 수집은 그 명령만 이어 갈 수 있어 뺀다. */
export function leftoverRecords(gitDir: string): string[] {
	if (mediaPending({ gitDir })) return [];
	return ['hub-write.json', 'hub-restore', 'hub-save.json', 'hub-catchup.json'].flatMap((name) => {
		const file = join(gitDir, name);
		const stat = lstatSync(file, { throwIfNoEntry: false });
		return stat && !(name === 'hub-catchup.json' && editing(file)) ? [file + ':' + stat.ino + ':' + stat.mtimeMs] : [];
	});
}

/** 라이브와 연결된 실험 전체에서 찾는다. 새로 끊긴 쓰기를 앞의 것과 구별할 수 있게 어느 파일인지까지 돌려준다. */
export function allLeftovers({ gitDir, commonDir }: WriterCheckout): string[] {
	const folder = join(commonDir, 'worktrees');
	const linked = lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(folder).map((name) => join(folder, name)) : [];
	return [...new Set([gitDir, ...linked])].flatMap(leftoverRecords);
}
