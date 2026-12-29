/** 첫 설치와 겹친 라이브 진단만 쓰기 차례를 내준 뒤 새 차례에서 다시 읽는다. */
import { readWhileActive } from '../../platform/read-while-active.server.ts';
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import type { WriteInspection } from './write.wire.ts';

/** 설치 중 외부 변경을 본 차례는 답을 보류하고 null을 돌려준다. */
export type ReadPhase = {
	defer(snapshot: WriteInspection): boolean;
	afterInstall: boolean;
};

/** 보류한 답은 첫 빌드가 끝난 뒤 새 차례에서만 완성한다. */
export type QueuedRead<T> = (job: (turn?: ReadPhase) => Promise<T | null>, signal?: AbortSignal) => Promise<T | null>;

/** 스테이징과 병합 충돌은 설치가 끝나기 전에도 바로 알린다. */
const duringInstall: ReadPhase = {
	defer: (snapshot) => snapshot.problem === 'external' && !snapshot.issue,
	afterInstall: false
};
const afterInstall: ReadPhase = { defer: () => false, afterInstall: true };

/** 조회와 미리 빌드가 한 번만 기다린다. 변경 요청의 첫 빌드 확인은 별도로 남긴다. */
export function createFirstBuildReads(pending: () => (() => Promise<void>) | undefined, stop: AbortSignal) {
	let installation: Promise<void> | undefined;
	let installed = false;

	/** 시작 복구를 통과한 뒤 큐 밖에서만 부른다. 기다리던 조회가 끊겨도 설치는 계속된다. */
	function wait() {
		const build = pending();
		if (!build || installed) return Promise.resolve();
		return installation ??= build().then(() => { installed = true; }).finally(() => { installation = undefined; });
	}

	/** 첫 대조를 시작할 때의 설치 여부를 쓴다. 대조 도중 설치가 끝나도 그때 읽은 파일은 다시 확인해야 한다. */
	async function read<T>(job: (turn?: ReadPhase) => Promise<T | null>, signal?: AbortSignal) {
		const active = signal ? AbortSignal.any([signal, stop]) : stop;
		const result = await inWriteQueue(() => job(!installed && pending() ? duringInstall : undefined), active);
		if (result !== null) return result;
		if (await readWhileActive(active, wait) === null) return null;
		return inWriteQueue(() => job(afterInstall), active);
	}

	return { read, wait };
}
