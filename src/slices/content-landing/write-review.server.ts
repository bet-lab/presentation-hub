/** 읽기 전용 진단과 확인한 외부 변경의 대조. 미리보기에서 빠진 바이트와 실행 비트도 확인에 묶는다. */
import { setTimeout as delay } from 'node:timers/promises';
import type { WriteTransaction } from './transaction.server.ts';
import type { FileMode, WriteInspection } from './write.wire.ts';
import { withFailureLog } from './failure-log.server.ts';
import { finalPath } from './final.wire.ts';
import { decode, fileTag, responseHeaders } from './write-request.server.ts';
import { singleStringField } from './write-request.wire.ts';

/** 검토 화면이 보이는 한 파일의 전후다. 큰 파일이나 원문을 공개하지 않는 종류는 경로와 변화만 보인다. */
type ChangeJson = {
	path: string;
	kind: 'added' | 'modified' | 'deleted' | 'mode';
	before: string | null;
	after: string | null;
	modes: { before: FileMode | null; after: FileMode | null };
};

/** 검토에 함께 보일 항목이 너무 많거나 알 수 없는 경로가 섞이면 일부만 확인받지 않는다. */
const MAX_FILES = 32;
const MAX_PREVIEW_BYTES = 8192;

/** 공용 장면 코드와 테마 글꼴은 숨김 경로와 외부 패키지를 제외하고 이름만 검토한다. */
function supportFile(path: string): boolean {
	if (path.length > 512 || path.split('/').some((part) =>
		!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part) || /^node_modules$/i.test(part))) return false;
	if (path.startsWith('scenes/_shared/')) return /\.(?:ts|js|svelte|css)$/.test(path);
	if (!/^themes\/[a-z0-9-]+\//.test(path)) return false;
	return /\.(?:woff2?|ttf|otf)$/i.test(path) || /\/fonts\/(?:[^/]+\/)*(?:LICENSE|OFL)(?:\.(?:txt|md))?$/i.test(path);
}

/** 내용의 공개할 수 있는 상대 경로만 허용한다. 폴더 목록이나 임의 파일 읽기 기능을 제공하지 않는다. */
function visiblePath(path: string, testResources: boolean): boolean {
	return /^decks\/[a-z0-9-]+\/deck\.json$/.test(path) || finalPath(path) !== null ||
		/^scenes\/[a-z0-9-]+\/(?:scene\.ts|Scene\.svelte|mount\.ts|preview\.json)$/.test(path) ||
		/^themes\/[a-z0-9-]+\/theme\.(?:css|json)$/.test(path) ||
		supportFile(path) ||
		/^media\/meta\/[a-f0-9]{2}\/[a-f0-9]{64}\.json$/.test(path) ||
		/^media\/derived\/[a-f0-9]{64}\/[a-z0-9-]+\.v[0-9]+\.[a-f0-9]{64}\.json$/.test(path) ||
		path === 'library/hub-tokens.json' || path === 'package.json' || path === 'pnpm-lock.yaml' ||
		(testResources && /^write-tests\/[a-z0-9-]{1,64}\.json$/.test(path));
}

/** 외부 변경의 경로 전체와 파일 목록이 일대일로 맞아야 한다. HEAD에 앞쪽 원문이 고정돼 있다. */
export function reviewTag(snapshot: WriteInspection, testResources: boolean): string | null {
	const { head, paths, changes, problem } = snapshot;
	if (problem !== 'external' || snapshot.issue || !changes.length || changes.length > MAX_FILES || paths.length !== changes.length) return null;
	const names = new Set(paths);
	if (names.size !== changes.length) return null;
	for (const { path, bytes, mode } of changes) {
		if (!names.delete(path) || !visiblePath(path, testResources)) return null;
		if (bytes === null ? mode !== undefined : mode !== '100644' && mode !== '100755') return null;
	}
	const contents = changes.map(({ path, bytes, mode }) => [path, mode, bytes === null ? null : fileTag(bytes)]);
	return fileTag(Buffer.from(JSON.stringify([head, contents])));
}

/** 덱의 제목은 목록에도 보인다. 발표자 노트와 임의 필드, 코드, 패키지 설정, 해석하지 못한 바이트는 보내지 않는다. */
function preview(path: string, bytes: Uint8Array | null): string | null {
	if (!bytes || bytes.length > MAX_PREVIEW_BYTES) return null;
	const text = decode(bytes);
	if (text === null) return null;
	if (path.startsWith('write-tests/')) return singleStringField(text, 'title') === null ? null : text;
	if (!path.startsWith('decks/')) return null;
	try {
		const value: unknown = JSON.parse(text);
		if (value && typeof value === 'object' && 'title' in value && typeof value.title === 'string' && value.title.length <= 512) {
			return JSON.stringify({ title: value.title });
		}
	} catch {
		return null;
	}
	return null;
}

/** 조치가 없는 상태에는 경로와 태그를 싣지 않는다. */
export function notice(state: 'clean' | 'blocked' | 'disabled', message: string) {
	return { body: { state, message, changes: [] }, tag: undefined };
}

/** 확인할 수 없는 파일의 이름이나 Git 오류 원문은 내보내지 않는다. */
export const blocked = (message = '변경 전체를 확인할 수 없어 쓰기를 멈췄습니다. 파일과 중단 기록을 확인해 주세요.') =>
	notice('blocked', message);

/** 검토한 변경이 있는 경우에만 사용자가 확인할 수 있는 태그를 내보낸다. */
export async function diagnose(tx: WriteTransaction, testResources: boolean) {
	const snapshot = await tx.inspect();
	if (snapshot.problem === null) return notice('clean', '');
	if (snapshot.issue === 'unmerged') return blocked('Git 인덱스에 병합 충돌이나 지원하지 않는 항목이 있습니다. 운영자에게 확인을 요청하세요.');
	if (snapshot.issue === 'staged') return blocked('스테이징된 변경이 있습니다. git diff --cached로 내용을 확인하고, 스테이징에만 있는 내용은 따로 저장한 뒤 스테이징을 해제하고 다시 확인하세요.');
	if (snapshot.paths.length > MAX_FILES) return blocked('변경 파일이 32개를 넘습니다. 운영자와 함께 전체 변경을 확인하세요.');
	if (snapshot.paths.some((path) => !visiblePath(path, testResources))) {
		return blocked('검토 범위 밖의 파일이 있습니다. 기기에서 무시 설정과 변경 파일을 확인하세요.');
	}
	if (snapshot.problem === 'external' && !snapshot.changes.length) {
		return blocked('확인할 수 없는 파일이 있습니다. 링크와 파일 형식, 읽기 권한을 확인하세요.');
	}
	const tag = reviewTag(snapshot, testResources);
	if (!tag) return blocked();
	const changes: ChangeJson[] = [];
	for (const { path, bytes, mode } of snapshot.changes) {
		const before = await tx.read(path, snapshot.head);
		if (before.head !== snapshot.head || (before.bytes === null && bytes === null)) return blocked();
		const same = bytes && before.bytes && Buffer.from(bytes).equals(before.bytes);
		if (same && mode === before.mode) return blocked();
		const kind = bytes === null ? 'deleted' : before.bytes === null ? 'added' : same ? 'mode' : 'modified';
		changes.push({
			path,
			kind,
			before: preview(path, before.bytes),
			after: preview(path, bytes),
			modes: { before: before.mode, after: mode ?? null }
		});
	}
	return { body: { state: 'changed', message: '변경된 파일 전체를 확인해 주세요. 덱은 제목만 표시합니다.', changes }, tag };
}

/**
 * 겹친 요청은 아직 파일을 읽지 않은 진단에만 모은다. 쓰기 큐에서 차례를 기다리는 진단도 여기에 든다. 읽기 시작한 진단은 요청이
 * 오기 전의 파일을 읽었을 수 있으므로, 그 뒤에 온 요청은 다음 진단을 함께 기다린다. 앞 진단이 끝나고 쉬는 동안에는 큐를 점유하지 않는다.
 */
export function createReviewReader<Target>(
	inTurn: (job: () => ReturnType<typeof diagnose>) => ReturnType<typeof diagnose>,
	inspect: (target: Target) => ReturnType<typeof diagnose>
) {
	let last = 0;
	let latest: Promise<unknown> | undefined;
	let waiting: ReturnType<typeof diagnose> | undefined;
	const read = async (target: Target, previous: typeof latest) => {
		await previous;
		const pause = last + 500 - performance.now();
		if (pause > 0) await delay(pause);
		const result = await inTurn(() => {
			waiting = undefined;
			return withFailureLog('review', () => inspect(target));
		}).catch(() => blocked());
		last = performance.now();
		return result;
	};
	return async (target: Target) => {
		const scan = latest = waiting ??= read(target, latest);
		const { body, tag } = await scan;
		// 큐에 들어가지 못한 진단은 시작하지 않고 끝난다. 그 결과에 뒤의 요청이 계속 모이지 않게 한다.
		if (waiting === scan) waiting = undefined;
		return Response.json(body, { headers: responseHeaders(tag) });
	};
}
