/** 보관과 복원도 다른 실험 명령과 같은 쓰기 차례에서만 실행한다. */
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout, checkAnchor, readHead } from './checkout.server.ts';
import { carriedMediaStream, readTransferFiles } from './committed-files.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import {
	DROP_REQUEST_BYTES, DROP_RESPONSE_BYTES, dropRef, readDropCommand, readDropCommandResponse,
	type DropCommandJson, type DropCommandResponseJson
} from './command-drop.wire.ts';
import {
	dropExperiment, dropPending, inspectDrop, nestedFolder, pendingReason, protectedDropRefs, readDropArchive, restoreDrop,
	type DropArchive
} from './drop.server.ts';
import { mediaPending, unfinished } from './experiment-media-files.server.ts';
import { originOf } from './experiment-origin.server.ts';
import { dropRegistration, experimentRefusal, restoreNameOccupied } from './experiment-owner.server.ts';
import { localCommand } from './experiment-request.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import { advances } from './objects.server.ts';
import type { LibraryPorts } from './ports.ts';
import { deleteShared, listShared, type SyncTarget } from './sync-flow.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { responseHeaders } from './write-request.server.ts';

type Experiments = ReturnType<typeof createExperimentService>;

const moving = '버리던 실험의 이동이 끝나지 않았습니다. 허브 서버를 다시 시작한 뒤 hub restore로 보관 목록을 확인하세요.';

export const dropUnknown = () => Response.json({
	state: 'unknown', code: 'recovery-needed', message: '작업 결과를 확인할 수 없습니다. hub restore로 보관 목록을 확인하세요.'
}, { status: 503, headers: responseHeaders() });

function reply(body: DropCommandResponseJson, status = 200) {
	if (!readDropCommandResponse(body) || Buffer.byteLength(JSON.stringify(body)) > DROP_RESPONSE_BYTES) return dropUnknown();
	return Response.json(body, { status, headers: responseHeaders() });
}

const reject = (code: string, message: string, status = 409) => reply({ state: 'rejected', code, message }, status);
const nested = (folder: string) => reject('nested', '작업 사본의 ' + JSON.stringify(folder) +
	' 폴더가 다른 Git 저장소이거나 읽을 수 없어 실험을 버리지 않았습니다. 폴더를 작업 사본 밖으로 옮긴 뒤 다시 확인하세요.');
export const dropDisabled = (message = '이 허브에서는 실험을 버리거나 복원할 수 없습니다.') => reject('read-only', message, 403);
export const dropBlocked = () => reject('blocked',
	'내용 폴더에 허브가 저장하지 않은 변경이나 끝나지 않은 쓰기가 있습니다. 내용 폴더에서 git status로 확인하고 변경을 폴더 밖으로 옮긴 뒤 다시 실행하세요.');
export const storageBlocked = () => reject('storage',
	'매체·데이터·캐시 폴더가 내용 폴더나 허브 폴더와 겹칩니다. HUB_MEDIA_STORE와 HUB_DATA_DIR를 서로 다른 폴더로 설정하고 허브 서버를 다시 시작하세요.');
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

/** 매체를 놓기 전과 복원 도중 이름을 선점당한 뒤에 같은 안내를 돌려준다. */
async function alreadyOpen(live: WriterCheckout, name: string, experiments: Experiments) {
	const open = await experiments.byName(live, name);
	if (open && !('message' in open)) {
		return reject('exists', `이름이 ${name}인 실험이 이미 열려 있어 덮지 않았습니다. ` + (open.owner === 'files'
			? `작업 사본 ${open.root}에서 hub status로 확인하고 이어서 편집하세요.` : `hub try ${name} 명령으로 이어받으세요.`));
	}
}

/**
 * 같은 저장소의 보관 커밋으로 누락된 기기 사본을 준비하고, 복구가 필요하면 그 해시를 알린다.
 * 끝내지 않은 참고 파일이나 등록하지 않은 매체는 되살린 사본의 검사가 알리게 한다.
 */
async function prepareMedia(live: WriterCheckout, { name, commit }: DropArchive, ports?: LibraryPorts) {
	const site = await bindCheckout(live);
	if (await restoreNameOccupied(site, name, commit)) return { occupied: true };
	const files = await readTransferFiles(site, commit, 'library');
	if (!files.library.length) return;
	if (!ports) throw new Error('참고 매체를 확인할 수 없습니다.');
	const result = ports.read(files.library);
	const hashes = result.ok ? result.value.hashes : [];
	if (!hashes.length) return;
	const plan = ports.registeredObjects(files.media, hashes);
	if ('invalid' in plan) return plan;
	const objects = plan.map((object) => ({
		object, bytes: files.carried.get(object.sha256) === object.size
			? carriedMediaStream(site, commit, object.sha256, object.size) : null
	}));
	const problem = await ports.restoreRegistered(site.root, site.commonDir, objects);
	checkAnchor(site);
	return problem;
}

/** 기기와 소유권은 미리보기와 실제 요청에서 각각 대조한다. 공유 삭제는 보관 성공 후의 별도 결과다. */
export async function dropInTurn(
	target: SyncTarget, command: DropCommandJson, experiments: Experiments, library?: LibraryPorts
) {
	const { live } = target;
	const stopped = (name: string) => pendingReason(live, name).catch(() => null);
	if (command.action === 'archives') return archives(live);
	if (command.action === 'restore') {
		const { ref, commit } = command;
		try {
			const archive = await readDropArchive(live, ref, commit);
			if (protectedDropRefs(live).has(ref) || dropPending(live, archive.name)) {
				return reject('pending', await stopped(archive.name) ?? moving);
			}
			const open = await alreadyOpen(live, archive.name, experiments);
			if (open) return open;
			// 실패해도 보관 ref는 남기고 새 브랜치나 작업 사본을 만들지 않는다.
			const problem = await prepareMedia(live, archive, library).catch(() => null);
			if (problem === null) return reject('library', '보관본의 저장소와 기기 매체 폴더를 확인한 뒤 다시 실행하세요.', 422);
			if (problem && 'occupied' in problem) return reject('exists',
				'같은 이름의 브랜치나 작업 폴더를 확인하고 이름이 겹치지 않도록 정리한 뒤 다시 실행하세요.');
			if (problem && 'invalid' in problem) return reject('library',
				'보관한 실험의 media:' + problem.invalid + ' 메타가 올바르지 않습니다. 보관본의 매체 등록을 확인하세요.', 422);
			if (problem) return reject('library', '보관한 실험이 쓰는 기기 매체가 없거나 손상됐습니다. ' +
				`media:${problem.sha256} 파일의 해시·크기·형식을 확인해 이 기기에 복구한 뒤 같은 명령을 다시 실행하세요.`, 422);
			const tree = await restoreDrop(live, ref, commit, experiments);
			return reply({ state: 'restored', name: tree.name, commit });
		} catch (error) {
			const name = dropRef(ref)?.name;
			const open = name && await alreadyOpen(live, name, experiments);
			if (open) return open;
			return reject('archive', experimentRefusal(error) ??
				'보관본을 열지 못했습니다. hub restore로 목록을 다시 보고 표시된 명령을 그대로 실행하세요.');
		}
	}

	const { name, checkout } = command;
	if (dropPending(live, name)) return reject('pending', await stopped(name) ?? moving);
	const tree = await experiments.byName(live, name);
	if (!tree || 'message' in tree || tree.branch !== name) {
		return reject('experiment', tree && 'message' in tree ? tree.message
			: `${name}은 hub try로 만든 실험이 아니어서 버리지 않았습니다. 직접 만든 작업 사본은 만든 쪽에서 정리하세요.`);
	}
	if (checkout && (tree.owner !== 'files' || checkout.repository !== commandRepositoryId(tree.commonDir) ||
		(await readHead(await bindCheckout(tree))).text !== checkout.commit)) {
		return reject('checkout',
			`hub try ${name}으로 받은 작업 사본에서 hub status로 커밋을 확인한 뒤 다시 실행하세요.`);
	}
	if (mediaPending(tree)) return reject('media', unfinished(tree));
	const report = await experiments.recover(tree);
	if (report?.active || report?.problem || await unresolved(live, name)) {
		return reject('conflict', '풀지 않은 충돌이 있습니다. 작업 사본에서 hub status로 확인하세요. ' +
			'따라잡기는 hub catchup --abort로 중단하고, 동기화 충돌은 풀어서 hub land로 반영한 뒤 버리세요.');
	}
	const preview = await inspectDrop(live, name, experiments).catch(nestedFolder);
	if (typeof preview === 'string') return nested(preview);
	if (!preview || (checkout && (preview.commit !== checkout.commit || preview.owner !== 'files'))) {
		return reject('changed', `작업 사본을 확인하지 못했습니다. 쓰기를 모두 멈추고 hub drop ${name} --preview를 다시 실행하세요.`);
	}
	const shared = (await listShared(target)).find((tip) => tip.name === name);
	const remote = shared?.commit ?? null;
	if (command.action === 'preview') return reply({ state: 'preview', preview, remote });
	if (command.token !== preview.token || (command.remote !== null && command.remote !== remote)) {
		return reject('changed', `확인한 실험이나 공유 커밋이 바뀌었습니다. hub drop ${name} --preview를 다시 실행하세요.`);
	}
	let archive: DropArchive;
	try {
		archive = await dropExperiment(live, name, command.token, experiments);
	} catch (error) {
		if (dropPending(live, name)) return reply({
			state: 'unknown', code: 'pending',
			message: (await stopped(name) ?? '보관 중에 멈췄습니다. 허브 서버를 다시 시작하면 이어서 보관합니다.') + ' 공유 브랜치는 그대로입니다.'
		}, 503);
		const folder = nestedFolder(error);
		if (folder !== null) return nested(folder);
		// 멈춘 뒤에 편집됐거나 이동하지 못한 경우, 원래 작업 사본을 다시 확인한 때만 거절로 보고한다.
		if (await inspectDrop(live, name, experiments).catch(() => null)) {
			return reject('changed', `실험을 이동하지 못했습니다. hub drop ${name} --preview로 변경을 다시 확인하세요.`);
		}
		return dropUnknown();
	}
	if (!command.remote) return reply({ state: 'dropped', archive, remote: 'kept' });
	const result = await deleteShared(target, { name, commit: command.remote }).catch(() => null);
	return reply({ state: 'dropped', archive, remote: result?.state === 'synced' ? 'deleted' : 'failed' });
}
