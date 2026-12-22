/** 보관과 복원도 다른 실험 명령과 같은 쓰기 차례에서만 실행한다. */
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout, checkAnchor, readHead } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import {
	DROP_REQUEST_BYTES, DROP_RESPONSE_BYTES, readDropCommand, readDropCommandResponse, type DropCommandJson, type DropCommandResponseJson
} from './command-drop.wire.ts';
import {
	dropExperiment, dropPending, inspectDrop, protectedDropRefs, readDropArchive, restoreDrop, type DropArchive
} from './drop.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import { originOf } from './experiment-origin.server.ts';
import { dropRegistration } from './experiment-owner.server.ts';
import { localCommand } from './experiment-request.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import { advances } from './objects.server.ts';
import type { LibraryPorts } from './ports.ts';
import { deleteShared, listShared, type SyncTarget } from './sync-flow.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { responseHeaders } from './write-request.server.ts';

type Experiments = ReturnType<typeof createExperimentService>;

export const dropUnknown = () => Response.json({
	state: 'unknown', code: 'recovery-needed', message: '작업 결과를 확인할 수 없습니다. hub restore로 보관 목록을 확인하세요.'
}, { status: 503, headers: responseHeaders() });

function reply(body: DropCommandResponseJson, status = 200) {
	if (!readDropCommandResponse(body) || Buffer.byteLength(JSON.stringify(body)) > DROP_RESPONSE_BYTES) return dropUnknown();
	return Response.json(body, { status, headers: responseHeaders() });
}

const reject = (code: string, message: string, status = 409) => reply({ state: 'rejected', code, message }, status);
export const dropDisabled = (message = '이 허브에서는 실험을 버리거나 복원할 수 없습니다.') => reject('read-only', message, 403);
export const dropBlocked = () => reject('blocked', '라이브의 외부 변경이나 중단 기록을 먼저 확인하세요.');
export const storageBlocked = () => reject('storage', '기기와 원격의 저장 위치를 확인하고 경로가 겹치지 않게 설정하세요.');
export const dropRequest = (request: Request, origin?: string) => localCommand(request, origin, readDropCommand, DROP_REQUEST_BYTES);

/** 임의의 Git ref나 아직 이동 중인 보관본을 복원 목록으로 내보내지 않는다. */
async function archives(live: WriterCheckout) {
	const held = protectedDropRefs(live);
	const found: DropArchive[] = [];
	const refs = await gitText(live.root, [
		'for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/hub/trash/'
	]);
	for (const line of refs.split('\n')) {
		const [ref, commit, alias] = line.split('\0');
		if (!ref || alias !== '' || held.has(ref)) continue;
		try {
			found.push(await readDropArchive(live, ref, commit));
		} catch {
			// 다른 도구의 ref, 검증되지 않은 보관본은 그대로 둔다.
		}
	}
	return reply({ state: 'archives', archives: found.sort((a, b) => b.archivedAt - a.archivedAt) });
}

/** 재시작으로 동기화 보고서를 잃어도 등록에 남은 원격 충돌 커밋이 라이브에 들어가기 전에는 버리지 않는다. */
async function unresolved(live: WriterCheckout, name: string) {
	const site = await bindCheckout(live);
	const record = dropRegistration(site, name);
	if (!record) return true;
	const origin = originOf(record, site.format, name);
	if (origin?.kind !== 'conflict') return false;
	const head = await readHead(site);
	return origin.commit.text !== head.text && !await advances(site, origin.commit, head);
}

/** 보관한 판의 참고와 매체만 검사한다. 작업 중인 덱이나 라이브 판을 대신 검사하지 않는다. */
async function canRestoreLibrary(live: WriterCheckout, commit: string, ports?: LibraryPorts) {
	const site = await bindCheckout(live);
	const files = await readTransferFiles(site, commit, 'library');
	if (!files.library.length && !files.themes.length) return true;
	if (!ports) return false;
	const result = ports.read(files.library);
	if (!result.ok || ports.themes.read([...files.library, ...files.themes]).issues.length) return false;
	const { hashes } = result.value;
	if (hashes.length) await ports.verifyMedia(site.root, site.commonDir, files.media, hashes, result.mediaUses);
	checkAnchor(site);
	return true;
}

/** 기기와 소유권은 미리보기와 실제 요청에서 각각 대조한다. 공유 삭제는 보관 성공 후의 별도 결과다. */
export async function dropInTurn(
	target: SyncTarget, command: DropCommandJson, experiments: Experiments, library?: LibraryPorts
) {
	const { live } = target;
	if (command.action === 'archives') return archives(live);
	if (command.action === 'restore') {
		const { ref, commit } = command;
		try {
			const archive = await readDropArchive(live, ref, commit);
			if (protectedDropRefs(live).has(ref) || dropPending(live, archive.name)) {
				return reject('pending', '이동 중인 실험을 먼저 복구하세요.');
			}
			// 실패해도 보관 ref는 남기고 새 브랜치나 작업 사본을 만들지 않는다.
			if (!await canRestoreLibrary(live, archive.commit, library).catch(() => false)) {
				return reject('library', '보관한 실험의 참고 자료와 기기 매체를 확인하세요.', 422);
			}
			const tree = await restoreDrop(live, ref, commit, experiments);
			return reply({ state: 'restored', name: tree.name, commit });
		} catch {
			return reject('archive', '보관 이름과 커밋, 같은 이름의 작업 사본을 확인하세요.');
		}
	}

	const { name, checkout } = command;
	if (dropPending(live, name)) return reject('pending', '이동 중인 실험을 먼저 복구하세요.');
	const tree = await experiments.byName(live, name);
	if (!tree || 'message' in tree || tree.branch !== name) return reject('experiment', '허브가 관리하는 실험만 버릴 수 있습니다.');
	if (checkout && (tree.owner !== 'files' || checkout.repository !== commandRepositoryId(tree.commonDir) ||
		(await readHead(await bindCheckout(tree))).text !== checkout.commit)) {
		return reject('checkout', '작업 사본의 저장소와 커밋, 파일 편집 권한을 확인하세요.');
	}
	if (mediaPending(tree)) return reject('media', '진행 중인 매체 추가나 참고 수집을 먼저 마치세요.');
	const report = await experiments.recover(tree);
	if (report?.active || report?.problem || await unresolved(live, name)) {
		return reject('conflict', '따라잡기와 동기화 충돌을 먼저 해결하세요.');
	}
	const preview = await inspectDrop(live, name, experiments).catch(() => null);
	if (!preview || (checkout && (preview.commit !== checkout.commit || preview.owner !== 'files'))) {
		return reject('changed', '작업 사본과 기록을 확인하고 다시 조회하세요.');
	}
	const shared = (await listShared(target)).find((tip) => tip.name === name);
	const remote = shared?.commit ?? null;
	if (command.action === 'preview') return reply({ state: 'preview', preview, remote });
	if (command.token !== preview.token || (command.remote !== null && command.remote !== remote)) {
		return reject('changed', '확인한 실험이나 공유 커밋이 바뀌었습니다. 다시 조회하세요.');
	}
	let archive: DropArchive;
	try {
		archive = await dropExperiment(live, name, command.token, experiments);
	} catch {
		if (dropPending(live, name)) return reply({
			state: 'unknown', code: 'pending', message: '보관 중에 멈췄습니다. 이동한 폴더와 보관 기록을 확인하세요. 공유 브랜치는 그대로입니다.'
		}, 503);
		// 멈춘 뒤에 편집됐거나 이동하지 못한 경우, 원래 작업 사본을 다시 확인한 때만 거절로 보고한다.
		if (await inspectDrop(live, name, experiments).catch(() => null)) {
			return reject('changed', '실험을 이동하지 못했습니다. 현재 변경을 다시 확인하세요.');
		}
		return dropUnknown();
	}
	if (!command.remote) return reply({ state: 'dropped', archive, remote: 'kept' });
	const result = await deleteShared(target, { name, commit: command.remote }).catch(() => null);
	return reply({ state: 'dropped', archive, remote: result?.state === 'synced' ? 'deleted' : 'failed' });
}
