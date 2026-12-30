/** 화면의 확인과 실행을 한 판에 묶는다. 읽기는 복구·인수하지 않고 쓰기는 기존 허가 큐 안에서만 한다. */
import { splitConflict } from './slide-resolution.server.ts';
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import { browserCommand, type BrowserExperimentCommand } from './browser-experiment.wire.ts';
import { abortCatchup, inspectCatchup, resolveCatchup, saveCatchup, type CatchupReport } from './catchup.server.ts';
import { strandedLibrary, strandedMessage } from './catchup-library.server.ts';
import { readRecord } from './catchup-state.server.ts';
import type { CatchupRecord } from './catchup.wire.ts';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readDropCommandResponse, type DropCommandJson } from './command-drop.wire.ts';
import { readLandCommandResponse } from './command.wire.ts';
import { digest } from './drop-journal.server.ts';
import { dropPending } from './drop.server.ts';
import { dropInTurn } from './drop-service.server.ts';
import { aheadOf } from './experiment-ahead.server.ts';
import { blockMessages } from './experiment-changes.wire.ts';
import { withFailureLog } from './failure-log.server.ts';
import type { QueuedRead } from './first-build-read.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import { confirmDropOwner, ownerRevision, type ManagedExperiment } from './experiment-owner.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import { finalFolder, findFinal, openStored } from './final-store.server.ts';
import { finalPath } from './final.wire.ts';
import type { BranchPlan, LandTurn } from './land-service.server.ts';
import type { LibraryPorts } from './ports.ts';
import { experimentName } from './sync-refs.server.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import { fieldCount } from './write-request.wire.ts';
import { conditionalJson, fileTag, refused, responseHeaders, stale } from './write-request.server.ts';
import { standingLock } from './write-blocks.server.ts';
import type { WriteInspection } from './write.wire.ts';
import type { WriterCheckout, WriterReadOnly } from './writer-guard.server.ts';

type Turn = (tx: WriteTransaction, live: WriterCheckout, plan?: LandTurn) => Promise<Response | BranchPlan>;
type Service = {
	read?: QueuedRead<Response>;
	openingWriter: Promise<{ tx: WriteTransaction } | null | undefined>;
	inspectWriter(): Promise<WriterCheckout | WriterReadOnly>;
	interrupted(): boolean;
	authorize(apply: Turn): Promise<Response>;
	localOrigin?: string;
	experiments?: ReturnType<typeof createExperimentService>;
	land(tx: WriteTransaction, live: WriterCheckout, branch: string, commit: string, expected: string, confirmMissing?: string, plan?: LandTurn): Promise<Response | BranchPlan>;
	/** 합치면 화면에 보인 것과 다른 결과가 나오거나 충돌하는 까닭이다. 없으면 null이다. */
	crossed(tree: ManagedExperiment, live: string, commit: string): Promise<string | null>;
	storage(live: WriterCheckout): boolean;
	remote: string | null;
	library?: LibraryPorts;
	changed(name: string): void;
};

const disabled = () => refused(403, '읽기 전용입니다.');
const blocked = () => refused(409, '허브 밖에서 바뀐 라이브 파일이나 중단 기록을 먼저 확인하세요.');
const unknown = () => refused(503, '처리 결과를 확인할 수 없습니다. 다시 실행하기 전에 현재 상태를 확인하세요.');
const unavailable = () => refused(503, '실험 상태를 불러오지 못했습니다. 잠시 후 다시 확인하세요.');
const reply = (body: object, tag?: string) => Response.json(body, { headers: responseHeaders(tag) });
const tagOf = (...parts: unknown[]) => fileTag(Buffer.from(JSON.stringify(parts)));

/** 두 쪽이 다르게 바꾼 최종본을 두 쪽에서 부르는 이름으로 알린다. 기록을 읽을 수 없으면 폴더의 이름이다. */
async function finalLabel({ root }: Checkout, id: string, { ours, theirs }: CatchupRecord): Promise<string> {
	const [own, other] = await Promise.all([ours, theirs].map(async (commit) => {
		const final = await findFinal(await openStored(root, [finalFolder(id)], commit), id);
		return final && ('record' in final ? final.record.name : id);
	}));
	const name = '최종본 「' + (own ?? other ?? id) + '」';
	if (own === null) return name + ', 실험에서 삭제함';
	if (other === null) return name + ', 라이브에서 삭제함';
	return own === other ? name : name + ', 라이브에서는 「' + other + '」';
}

/** 임의 파일의 이름이나 본문은 응답하지 않는다. 알려진 내용의 id, 나머지는 두 부모에 고정된 번호로 구별한다. */
function label(site: Checkout, record: CatchupRecord, path: string): string | Promise<string> {
	const deck = /^decks\/([a-z0-9-]+)\/deck\.json$/.exec(path);
	if (deck) return '덱 ' + deck[1];
	const scene = /^(scenes|themes)\/([a-z0-9-]+)\/(Scene\.svelte|scene\.ts|theme\.css|theme\.json|preview\.json)$/.exec(path);
	if (scene) return (scene[1] === 'scenes' ? '컴포넌트 ' : '테마 ') + scene[2] + ' · ' + scene[3];
	const final = finalPath(path);
	return final ? finalLabel(site, final.id, record) : '항목 ' + (record.items.findIndex((item) => item.path === path) + 1);
}

/** 같은 이름으로 복원해도 등록이 다르다. 해결 중 파일의 원문·실행 권한도 확인 뒤에 바뀔 수 있다. */
export async function inspectTree(home: Checkout, live: string, tree: ManagedExperiment) {
	const site = await bindCheckout(tree);
	const current = await (await openWriteTransaction(tree)).inspect();
	const record = readRecord(site);
	if (record === undefined || (current.problem && current.problem !== 'external')) return null;
	const report = record && await inspectCatchup(tree);
	if (report?.problem || (report && report.head !== current.head)) return null;
	const registration = confirmDropOwner(home, site, tree);
	const changes = current.changes.map(({ path, mode, bytes }) => [path, mode, bytes && fileTag(bytes)]);
	if (record && current.paths.length !== changes.length) return null;
	const revision = ownerRevision(home, tree.name);
	const tag = tagOf(registration, revision, live, current.head, record, current.problem, changes);
	const items = record && report ? await Promise.all(report.unresolved.map(async ({ path, kind }) => ({
		path, id: digest(JSON.stringify([tag, path])), kind, label: await label(site, record, path),
		slides: (await splitConflict(site, record.items.find((item) => item.path === path)))?.summary
	}))) : [];
	const body = {
		state: 'managed', name: tree.name, owner: tree.owner, commit: current.head, live,
		dirty: !record && current.problem !== null,
		parent: record?.theirs ?? null,
		items: items.map(({ id, kind, label, slides }) => ({ id, kind, label, ...(slides && { slides }) }))
	};
	return { registration, revision, tag, body, items };
}

/** 반영 거절 원문의 경로가 화면 응답에 섞이지 않게 한다. 검사의 까닭은 hub land와 같은 줄을 준다. */
async function landed(response: Response, owner: ManagedExperiment['owner']) {
	const result = readLandCommandResponse(await response.json());
	if (!result || result.state === 'unknown') return unknown();
	if (result.state === 'warning') return Response.json(result, { status: 409, headers: responseHeaders() });
	if (result.state === 'rejected') {
		if (result.code === 'prepare') return refused(response.status, result.message);
		if (result.code === 'validation') {
			const [, ...reasons] = result.message.split('\n');
			return refused(422, ['합친 내용이 검사를 통과하지 못했습니다. 라이브는 그대로입니다.', ...reasons].join('\n'));
		}
		if (result.code === 'conflict') {
			return refused(409, '라이브와 충돌했습니다. ' + (owner === 'files' ? '실험 폴더에서 hub catchup으로' : '「라이브 변경 가져오기」로') +
				' 해결한 뒤 다시 합치세요.');
		}
		return refused(response.status, '라이브에 합치지 못했습니다. 현재 커밋과 라이브 쓰기 상태를 확인하세요.');
	}
	const { state, head, ...looks } = result;
	return reply({ state, commit: head, ...looks });
}

/** 조회는 설치가 끝난 뒤에도 처음부터 권한과 원문을 대조한다. 변경은 허가받은 차례에서만 실행한다. */
export function createBrowserExperiments(o: Service) {
	const { experiments } = o;
	const read: QueuedRead<Response> = o.read ?? inWriteQueue;

	/** 로컬 명령과 같은 보관 절차를 부르고 공개할 필드만 골라 돌려준다. */
	async function drop(live: WriterCheckout, command: DropCommandJson) {
		if (!experiments || !o.storage(live)) return refused(409, '보관에 필요한 저장 위치를 확인하세요.');
		const response = await dropInTurn({ live, remote: o.remote }, command, experiments, o.library);
		const result = readDropCommandResponse(await response.json());
		if (!result || result.state === 'unknown') return unknown();
		if (result.state === 'rejected') return refused(response.status, result.message);
		return result;
	}

	/** 보관 목록을 다시 읽고 이전에 본 참조와 전체 커밋이 모두 맞아야 복원한다. */
	async function catalog(live: WriterCheckout, base: string, restore?: { tag: string; archive: string }) {
		const list = await drop(live, { action: 'archives' });
		if (list instanceof Response) return list;
		if (list.state !== 'archives') return unavailable();
		const archives = list.archives.map(({ name, commit, archivedAt, ref }) => ({
			name, commit, archivedAt, id: digest(JSON.stringify([ref, commit]))
		}));
		const tag = tagOf(base, archives);
		if (!restore) return reply({ state: 'live', base, archives }, tag);
		const archive = list.archives[archives.findIndex(({ id }) => id === restore.archive)];
		if (!archive || tag !== restore.tag) return stale();
		const result = await drop(live, { action: 'restore', ref: archive.ref, commit: archive.commit });
		if (result instanceof Response) return result;
		if (result.state !== 'restored') return unknown();
		o.changed(result.name);
		return reply(result);
	}

	/** 라이브를 옮긴 뒤의 실패는 거절로 답하지 않는다. 거절로 읽으면 이미 합친 것을 다시 합치려 한다. */
	async function land(tx: WriteTransaction, live: WriterCheckout, tree: ManagedExperiment, commit: string, before: string, confirmMissing?: string, plan?: LandTurn) {
		const moved = async () => (await tx.inspect()).head !== before;
		try {
			const beforeCheck = async () => {
				const crossed = await o.crossed(tree, before, commit);
				return crossed ? refused(409, crossed) : null;
			};
			// 셋째에는 차례를 얻기 직전의 저장까지 포함해 여기서 겹침을 본다.
			if (plan && !plan.plan) {
				const blocked = await beforeCheck();
				if (blocked) return blocked;
			}
			const response = await o.land(tx, live, tree.name, commit, before, confirmMissing, plan);
			if (!(response instanceof Response)) return {
				...response, reviewedLive: plan?.input.reviewedLive ?? before, beforeCheck
			};
			return !response.ok && await moved() ? unknown() : landed(response, tree.owner);
		} catch (error) {
			if (await moved().catch(() => true)) return unknown();
			throw error;
		}
	}

	type Input = { tag: string; command: BrowserExperimentCommand };
	/** 변경 요청은 실험과 라이브를 함께 가리키는 태그가 맞을 때만 실행한다. */
	async function turn(tx: WriteTransaction, live: WriterCheckout, name: string | null, request: Input | WriteInspection, plan?: LandTurn) {
		if (!experiments) return disabled();
		const current = 'command' in request ? await tx.recover() : request;
		const input = 'command' in request ? request : undefined;
		if (current.problem) return blocked();
		const home = await bindCheckout(live);
		const base = digest(JSON.stringify([home.identity, current.head]));
		const command = input?.command;
		if (command?.action === 'restore' && input) return catalog(live, base, { tag: input.tag, archive: command.archive });
		if (name === null) return catalog(live, base);
		if (!experimentName(name)) return disabled();
		if (dropPending(live, name)) return refused(409, '중단된 보관 작업을 먼저 복구하세요.');
		if (command?.action === 'create') {
			if (base !== command.base) return stale();
			const made = await experiments.take(live, name, 'hub', { live: current.head, previous: null });
			if ('message' in made) return refused(409, '실험을 만들지 못했습니다. 이름이 겹치거나 준비가 끝나지 않았습니다.');
			await experiments.track(made);
			return reply({ state: 'created', name });
		}
		const tree = await experiments.byName(live, name);
		if (plan && (!tree || 'message' in tree)) return stale();
		if (!tree) return disabled();
		if ('message' in tree || mediaPending(tree)) return refused(409, '진행 중인 작업과 실험 등록 상태를 확인하세요.');
		if (input && (await experiments.recover(tree))?.problem) return unavailable();
		// 처음 승인한 라이브로 태그를 다시 만들면 실험 쪽 변화만 가려낸다. 실제 병합은 매번 새 라이브에서 한다.
		const view = await inspectTree(home, plan?.input.reviewedLive ?? current.head, tree);
		if (!view) return unavailable();
		if (!input || !command) {
			return reply({ ...view.body, ...await aheadOf(live.root, { live: current.head, head: view.body.commit }) }, view.tag);
		}
		if (view.tag !== input.tag) return stale();
		const { commit, dirty, parent } = view.body;
		if (command.action === 'take' || command.action === 'give') {
			const owner = command.action === 'take' ? 'hub' : 'files';
			if (owner === tree.owner || dirty) return refused(409, '파일 변경을 먼저 저장하고 편집 권한을 확인하세요.');
			const result = await experiments.take(live, name, owner, {
				live: current.head, previous: { registration: view.registration, revision: view.revision, commit }
			});
			if ('message' in result) return refused(409, '편집 권한을 넘기지 못했습니다. 파일과 소유권을 확인하세요.');
			await experiments.track(result);
			o.changed(name);
			return reply({ state: 'updated' });
		}
		// 합치기는 실험의 파일과 브랜치를 바꾸지 않으므로 파일 편집자가 맡은 동안에도 받는다. 나머지는 허브가 맡은 실험에서만 한다.
		if (tree.owner !== 'hub' && command.action !== 'land') return disabled();
		if (command.action === 'preview' || command.action === 'drop') {
			const result = await drop(live, command.action === 'drop'
				? { action: 'drop', name, checkout: null, token: command.token, remote: command.remote }
				: { action: 'preview', name, checkout: null });
			if (result instanceof Response) return result;
			if (result.state === 'preview') {
				const { token, changes, commit: before, owner, live: main } = result.preview;
				if (before !== commit || owner !== 'hub' || main !== current.head) return stale();
				// 명령의 미리보기는 커밋을 모두 센다. 화면은 관리 창과 같은 수를 보인다
				const { unlanded } = await aheadOf(live.root, { live: main, head: commit });
				return reply({ state: 'preview', unlanded, token, changed: changes.length, remote: result.remote });
			}
			if (result.state === 'dropped') return reply({ state: 'dropped', remote: result.remote });
			return unknown();
		}
		if (dirty) return refused(409, blockMessages.dirty[tree.owner]);
		if (command.action === 'land' && !parent) return land(tx, live, tree, commit, current.head, command.confirmMissing, plan);
		const { library } = o;
		const check = library && ((merged: string, conflicts: readonly string[]) =>
			strandedLibrary(library, tree, { ours: commit, theirs: parent ?? current.head, merged, conflicts }));
		let result: CatchupReport;
		if (command.action === 'catchup' && !parent) {
			result = await experiments.catchup(tree, commit, current.head, check);
		} else if (command.action === 'abort' && parent) {
			result = await experiments.whilePaused(tree, () => abortCatchup(tree));
		} else if (command.action === 'finish' && parent && !view.items.length) {
			result = await experiments.whilePaused(tree, () => saveCatchup(tree, undefined, check));
		} else if (command.action === 'resolve' && parent) {
			const item = view.items.find(({ id }) => id === command.item);
			if (!item) return stale();
			result = await experiments.whilePaused(tree, () => resolveCatchup(tree, { path: item.path, choice: command.choice }));
		} else return refused(409, '라이브 변경을 가져오는 중인지와 아직 해결하지 않은 항목을 확인하세요.');
		if (result.problem === 'markers') return refused(409, '충돌 표시가 남아 있습니다. 실험 또는 라이브의 내용을 고르세요.');
		if (result.problem === 'library') {
			return refused(409, strandedMessage(result.stranded ?? { uses: [], issues: [] }, command.action === 'catchup'));
		}
		if (result.problem) return refused(409, '라이브 변경을 가져오지 못했습니다. 파일과 남은 충돌을 다시 확인하세요.');
		// 라이브의 커밋을 이미 모두 가진 실험은 그대로다
		if (command.action === 'catchup' && !result.active && result.head === commit) return reply({ state: 'unchanged', commit });
		o.changed(name);
		return reply({ state: 'updated', ...(result.kept && { kept: { commit: result.kept.commit, files: result.kept.paths.length } }) });
	}

	return async (request: Request) => {
		const query = new URL(request.url).searchParams;
		if (request.method === 'GET' || request.method === 'HEAD') {
			if (query.size && (query.size !== 1 || !query.has('name'))) return refused(400, '실험 이름만 지정하세요.');
			const opened = await o.openingWriter;
			if (!opened) return opened === null ? disabled() : unavailable();
			const result = await withFailureLog('experiments', () => read(async (phase) => {
				if (o.interrupted()) return unavailable();
				const live = await o.inspectWriter();
				if ('message' in live || !experiments) return disabled();
				if (await standingLock(live)) return blocked();
				const current = await opened.tx.inspect();
				if (phase?.defer(current)) return null;
				const answer = await turn(opened.tx, live, query.get('name'), current);
				return answer instanceof Response ? answer : unavailable();
			}, request.signal)).catch(unavailable);
			return result ?? unavailable();
		}
		if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
		const site = request.headers.get('sec-fetch-site');
		if (site !== null && site !== 'same-origin') return disabled();
		if (query.size) return refused(400, '요청 주소를 확인하세요.');
		const create = request.headers.has('if-none-match');
		const input = await conditionalJson(request, 4096, o.localOrigin, create);
		if (input instanceof Response) return input;
		const command = browserCommand(input.text);
		if (!command || fieldCount(input.text) !== Object.keys(command).length || create !== (command.action === 'create')) return refused(400, '실험과 작업을 확인하세요.');
		return o.authorize((tx, live, plan) => turn(tx, live, 'name' in command ? command.name : null, { tag: input.tag, command }, plan));
	};
}
