/** 요청의 대상은 남긴 때에 있으면 된다. 대상이 없는 요청이 새로 들어온 잘못인지, 그 뒤에 지우거나 옮긴 것인지 Git 이력으로 가른다. */
import { realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import type { LibraryFile, RequestPorts, RequestRow, SourceIssue } from './ports.ts';
import type { WriterPorts } from './writer-guard.server.ts';

/** 검사하는 판과, 그 판을 받을 쪽이 이미 가진 판이다. 받을 쪽이 비어 있으면 base가 없다. */
export type RequestHistory = { site: Checkout; commit: string; base: string | null };
type Copy = { row: RequestRow; bytes: Uint8Array };

/** 막은 요청과 까닭을 서버 로그와 검사 결과의 한 줄로 적는다. */
export const issueLine = ({ file, path, rule }: SourceIssue) => '[' + rule + '] ' + file + (path ? '#' + path : '');

const commitOf = (root: string, revision: string) =>
	gitText(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', revision + '^{commit}']);

/** 워크트리의 최상위에서 브랜치를 연 폴더만 이력과 견준다. 그 밖에서는 대상이 없는 요청을 모두 알린다. */
export async function requestHistory(
	root: string, readCheckout: WriterPorts['readCheckout'], commit: string, base: string
): Promise<RequestHistory | null> {
	const found = await readCheckout(root);
	if (!found?.branch) return null;
	const site = await bindCheckout({ root: realpathSync.native(root), commonDir: found.commonDir, branch: found.branch });
	return { site, commit: await commitOf(root, commit), base: await commitOf(root, base).catch(() => null) };
}

/** 상태와 답을 고치거나 글에서 번호만 뺀 요청도 같은 요청이다. 읽지 못하는 파일은 바이트가 같을 때만 같은 요청으로 본다. */
function same(before: Copy, after: Copy, sameRequest?: RequestPorts['sameRequest']) {
	if (Buffer.compare(before.bytes, after.bytes) === 0) return true;
	const [old, now] = [before.row.request, after.row.request];
	return old !== null && now !== null &&
		(isDeepStrictEqual(old.target, now.target) || sameRequest?.(after.row.file, old, now) === true);
}

/** 판마다 그때의 덱과 라이브러리로 요청을 한 번씩만 읽는다. */
function openVersions(site: Checkout, read: RequestPorts['read']) {
	const versions = new Map<string, Promise<Copy[]>>();
	async function open(commit: string) {
		const files = await readTransferFiles(site, commit, 'requests');
		const rows = files.requests.length ? await read(null, files) : [];
		// 원문은 큰 묶음의 일부다. 판마다 묶음 전체를 붙들지 않게 요청만 옮겨 담는다.
		return rows.map((row, i) => ({ row, bytes: new Uint8Array(files.requests[i].bytes) }));
	}
	return (commit: string) => {
		const opened = versions.get(commit) ?? open(commit);
		versions.set(commit, opened);
		return opened;
	};
}

/**
 * 받을 쪽에 이미 있던 요청과, 요청 파일을 바꾼 커밋 가운데 대상이 있던 커밋이 남은 요청은 통과시킨다. 까닭은 목록에만 보인다.
 * 요청대로 구간을 지우거나 멈춤점을 옮긴 저장을 그 요청이 막지 않는다. 이력을 읽지 못하면 까닭이 있는 요청을 모두 돌려준다.
 */
export async function introducedRequestIssues(
	requests: readonly LibraryFile[], rows: readonly RequestRow[], read: RequestPorts['read'], open: () => Promise<RequestHistory | null>,
	sameRequest?: RequestPorts['sameRequest']
): Promise<SourceIssue[]> {
	const broken = rows.flatMap((row, i) => row.issues.length ? [{ row, bytes: requests[i].bytes }] : []);
	if (!broken.length) return [];
	const history = await open().catch(() => null);
	if (!history) return broken.flatMap(({ row }) => row.issues);
	const { site, commit, base } = history;
	const at = openVersions(site, read);

	async function settled(copy: Copy) {
		const { file, id, request } = copy.row;
		// 덱 폴더의 이름을 바꾸면 요청의 경로도 바뀐다. 발급한 id가 같으면 같은 요청이다.
		const alike = async (version: string) => (await at(version))
			.filter(({ row }) => row.file === file || (id !== null && row.id === id))
			.filter((written) => same(written, copy, sameRequest));
		if (base && (await alike(base)).length) return true;
		if (!request || id === null) return false;
		// 이름을 바꾸기 전의 폴더에서 남긴 커밋도 찾는다.
		const log = await gitText(site.root, [
			'--no-literal-pathspecs', 'rev-list', '--reverse', commit, '--', file, ':(glob)decks/*/requests/' + id + '.json'
		]);
		for (const version of log ? log.split('\n') : []) {
			if ((await alike(version)).some(({ row }) => !row.issues.length)) return true;
		}
		return false;
	}

	const issues: SourceIssue[] = [];
	for (const copy of broken) {
		if (!await settled(copy).catch(() => false)) issues.push(...copy.row.issues);
	}
	return issues;
}
