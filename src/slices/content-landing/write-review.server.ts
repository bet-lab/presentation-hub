/** 읽기 전용 진단과 확인한 외부 변경의 대조. 미리보기에서 빠진 바이트와 실행 비트도 확인에 묶는다. */
import { setTimeout as delay } from 'node:timers/promises';
import type { WriteTransaction } from './transaction.server.ts';
import type { FileMode, WriteInspection } from './write.wire.ts';
import type { ReadPhase, QueuedRead } from './first-build-read.server.ts';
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
/** 한꺼번에 검토하지 못할 때 보이는 앞의 이름 수다. */
const FIRST_NAMES = 5;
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
export const blocked = (message = '저장하다 끊긴 기록이 남았거나 바뀐 파일을 다 읽지 못했습니다. ' +
	'파일과 기록을 삭제하지 말고 잠시 뒤 상태를 다시 확인하세요. 그대로면 허브 서비스의 기록에서 원인을 보고 다시 시작하세요.') =>
	notice('blocked', message);

/** 허브 밖에서 바뀐 파일을 이 화면에서 검토할 수 없다. 전체 개수와, 검토에 보일 수 있는 종류의 앞 이름만 싣는다. */
function unreviewable(message: string, count: number, names: string[] = []) {
	const { body, tag } = blocked(message);
	return { body: { ...body, files: { count, names: names.slice(0, FIRST_NAMES) } }, tag };
}

/** 검토한 변경이 있는 경우에만 사용자가 확인할 수 있는 태그를 내보낸다. */
export async function diagnose(tx: WriteTransaction, testResources: boolean, inspected?: WriteInspection) {
	const snapshot = inspected ?? await tx.inspect();
	const { problem, issue, paths } = snapshot;
	if (problem === null) return notice('clean', '');
	if (issue === 'unmerged') {
		return blocked('Git 인덱스에 병합 충돌이나 허브가 다루지 않는 항목이 있습니다. ' +
			'터미널에서 내용 폴더의 git status로 확인하고, 하던 병합을 끝내거나 취소한 뒤 다시 확인하세요.');
	}
	if (issue === 'staged') return blocked('스테이징된 변경이 있습니다. git diff --cached로 내용을 확인하고, 스테이징에만 있는 내용은 따로 저장한 뒤 스테이징을 해제하고 다시 확인하세요.');
	const visible = paths.filter((path) => visiblePath(path, testResources));
	if (paths.length > MAX_FILES) {
		return unreviewable(`바뀐 파일이 ${paths.length}개라 여기에서 검토할 수 없습니다(${MAX_FILES}개까지). ` +
			`터미널에서 내용 폴더의 git status로 전체를 보고, 남길 파일은 실험으로 옮긴 뒤 라이브의 변경을 ${MAX_FILES}개 이하로 줄이세요.`,
		paths.length, visible);
	}
	if (visible.length < paths.length) {
		return unreviewable(`바뀐 파일 ${paths.length}개 가운데 ${paths.length - visible.length}개는 여기에서 검토하지 않는 종류입니다. ` +
			'터미널에서 내용 폴더의 git status로 찾아, 새 파일은 다른 폴더로 옮기고 고친 파일은 되돌리세요.', paths.length);
	}
	if (problem === 'external' && !snapshot.changes.length) {
		const message = '바뀐 파일 가운데 읽지 못한 것이 있습니다. ' +
			'터미널에서 내용 폴더의 git status로 찾아 링크인지, 읽을 권한이 있는지 확인하세요.';
		return paths.length ? unreviewable(message, paths.length) : blocked(message);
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
	return { body: { state: 'changed', message: '바뀐 파일을 검토해 받아들이거나 버리면 다시 저장할 수 있습니다.', changes }, tag };
}

type Diagnosis = Awaited<ReturnType<typeof diagnose>>;

/**
 * 한 진단의 마지막 대조가 시작될 때까지 온 요청만 그 결과를 받는다. 첫 설치를 기다리느라 앞 대조를 버렸다면
 * 큐에 다시 들어갈 때까지 온 요청도 함께 읽는다. 진단 사이에 쉬는 동안에는 큐를 점유하지 않는다.
 */
export function createReviewReader<Target>(
	inTurn: QueuedRead<Diagnosis>,
	inspect: (target: Target, turn?: ReadPhase) => Promise<Diagnosis | null>
) {
	let last = 0;
	let arrived = 0;
	const read = async (target: Target) => {
		const pause = last + 500 - performance.now();
		if (pause > 0) await delay(pause);
		let through: number | undefined;
		const result = await withFailureLog('review', () => inTurn(async (turn) => {
			through = arrived;
			const diagnosis = await inspect(target, turn);
			if (diagnosis === null) through = undefined;
			return diagnosis;
		})).catch(() => blocked());
		last = performance.now();
		// 큐에 들어가지 못했거나 설치가 실패하면 함께 기다리던 요청을 모두 막는다.
		return { through: through ?? arrived, diagnosis: result ?? blocked() };
	};
	let active: ReturnType<typeof read> | undefined;
	const join = (target: Target) => active ??= read(target).finally(() => { active = undefined; });
	return async (target: Target) => {
		const order = ++arrived;
		const scan = await join(target);
		const { body, tag } = (order <= scan.through ? scan : await join(target)).diagnosis;
		return Response.json(body, { headers: responseHeaders(tag) });
	};
}
