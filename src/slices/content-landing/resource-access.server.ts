/** 덱·참고·테마가 같은 큐에서 같은 작업 공간과 편집 주체를 확인한다. */
import { lstatSync } from 'node:fs';
import { basename, join } from 'node:path';
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import { catchupActive } from './catchup.server.ts';
import { dropPending } from './drop.server.ts';
import { withFailureLog } from './failure-log.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner } from './experiment-owner.server.ts';
import { inspectWorkspaceHold } from './experiment-service.server.ts';
import type { ValidateWrite, WritePorts } from './ports.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import { refused, uncertain } from './write-request.server.ts';
import type { WriterCheckout, WriterReadOnly } from './writer-guard.server.ts';
import type { WriteReport } from './write.wire.ts';

type Opening = { tx: WriteTransaction; writer: WriterCheckout } | null | undefined;
type Turn = (tx: WriteTransaction, live: WriterCheckout) => Promise<Response>;
type Service = {
	contentRoot: string;
	listWorkspaces?: WritePorts['listWorkspaces'];
	localOrigin?: string;
	openingWriter: Promise<Opening>;
	inspectWriter(): Promise<WriterCheckout | WriterReadOnly>;
	interrupted(): boolean;
	byName?: ExperimentOwner['byName'];
	authorize(apply: Turn): Promise<Response>;
	validate: ValidateWrite;
	complete(before: string, report: WriteReport, name?: string): Response;
};
type Site = { writer: WriterCheckout; tx: WriteTransaction; head: string };
/** held는 쓸 수 있는 곳이 외부 변경 때문에 잠시 잠겼다는 뜻이다. 풀려도 알림이 없으므로 화면이 다시 읽어 확인한다. */
export type Access = { writable: boolean; held: 'live' | 'experiment' | null };
type Reader = {
	/** 실패했을 때 로그에 적을 조회의 종류다. */
	kind: string;
	/** 요청이 온 때의 변경 알림 판이다. */
	revision?(): string | undefined;
	readOnly(root: string): Promise<Response>;
	committed(site: Site, access: Access): Promise<Response>;
};

export const readOnly = () => refused(403, '읽기 전용입니다.');
const paused = () => refused(409, '외부 변경이나 중단 기록을 먼저 확인해 주세요.');
const missing = () => refused(404, '작업 공간을 찾지 못했습니다.');
export const unavailable = () => refused(503, '현재 상태를 확인할 수 없습니다.');

export type ResourceAccess = ReturnType<typeof createResourceAccess>;

/** 브랜치를 옮긴 뒤의 문제는 저장하지 않았다고 답할 수 없다. 저장을 마쳤으면 null이다. */
export function saveProblem(
	access: ResourceAccess, head: string, report: WriteReport, name: string | undefined, rejected: string
): Response | null {
	if (report.problem === 'journal' || (report.problem && report.head !== head)) return uncertain();
	if (report.problem === 'invalid') return refused(422, rejected);
	const response = access.complete(head, report, name);
	return response.ok ? null : response;
}

export function createResourceAccess(o: Service) {
	/** 목록에서 열 수 있다고 확인한 폴더만 읽는다. 주소의 이름으로 폴더를 만들지 않는다. */
	async function workspace(name: string) {
		const list = await o.listWorkspaces?.(o.contentRoot);
		if (!list) throw new Error('작업 공간 목록을 읽을 수 없습니다.');
		return list.workspaces.find((entry) => entry.openable && entry.name === name)?.path;
	}

	/** 쓰기가 꺼져도 작업 사본의 일부만 노출할 수 없다. 연결된 사본 자체를 내용 경로로 연 경우도 같다. */
	async function settled(name: string | undefined, root: string) {
		if (name === undefined && !lstatSync(join(root, '.git'), { throwIfNoEntry: false })?.isFile()) return true;
		const { gitDir, paused } = await inspectWorkspaceHold(name ?? basename(root), root);
		return !paused && !lstatSync(join(gitDir, 'hub-write.json'), { throwIfNoEntry: false });
	}

	async function inspect(opened: Exclude<Opening, undefined>, name: string | undefined, reader: Reader) {
		if (o.interrupted() || (name !== undefined && opened && dropPending(opened.writer, name))) return unavailable();
		const root = name === undefined ? o.contentRoot : await workspace(name);
		if (!root) return missing();
		if (opened === null) return await settled(name, root) ? reader.readOnly(root) : unavailable();
		const current = await opened.tx.inspect();
		if (current.problem && current.problem !== 'external') return unavailable();
		const live = await o.inspectWriter();
		if (name === undefined) {
			const allowed = !('message' in live);
			return reader.committed({ writer: opened.writer, tx: opened.tx, head: current.head }, {
				writable: allowed && !current.problem, held: allowed && current.problem ? 'live' : null
			});
		}
		if ('message' in live) return unavailable();
		const tree = await o.byName?.(live, name);
		if (!tree) return reader.readOnly(root);
		if ('message' in tree || tree.root !== root || mediaPending(tree) || catchupActive(tree)) return unavailable();
		if (tree.owner === 'files') return reader.readOnly(root);
		const tx = await openWriteTransaction(tree);
		const inspection = await tx.inspect();
		if (inspection.problem && inspection.problem !== 'external') return unavailable();
		// 라이브가 멈추면 실험의 저장도 멈춘다. 둘 다 바뀌었으면 라이브부터 풀어야 한다.
		const held = current.problem ? 'live' : inspection.problem ? 'experiment' : null;
		return reader.committed({ writer: tree, tx, head: inspection.head }, { writable: held === null, held });
	}

	/** GET은 복구나 인수를 하지 않는다. 훅이 사라진 라이브도 처음 고정한 핸들로 읽는다. 기다리다 끊긴 요청은 읽지 않는다. */
	async function read({ signal }: Request, name: string | undefined, reader: Reader) {
		// 조회를 끝낸 뒤의 판을 붙이면 그 사이에 온 변경까지 읽었다고 오인한다. 차례를 기다린 뒤의 판도 쓰지 않는다. 화면이 함께 보낸
		// 다른 조회는 먼저 답을 받아, 기다리는 동안 온 변경을 담지 못했을 수 있다.
		const revision = reader.revision?.();
		const opened = await o.openingWriter;
		if (opened === undefined) return unavailable();
		return inWriteQueue(() => withFailureLog(reader.kind, async () => {
			const response = await inspect(opened, name, reader);
			if (revision) response.headers.set('X-Hub-Event-Revision', revision);
			return response;
		}), signal).catch(unavailable);
	}

	async function write(name: string | undefined, apply: (site: Site) => Promise<Response>) {
		if (await o.openingWriter === undefined) return unavailable();
		return o.authorize(async (tx, live) => {
			const current = await tx.recover();
			if (current.problem) return paused();
			if (name === undefined) return apply({ writer: live, tx, head: current.head });
			if (dropPending(live, name)) return paused();
			const root = await workspace(name);
			if (!root) return missing();
			const tree = await o.byName?.(live, name);
			if (!tree || 'message' in tree || tree.root !== root || tree.owner !== 'hub') return readOnly();
			if (mediaPending(tree) || catchupActive(tree)) return paused();
			const experiment = await openWriteTransaction(tree);
			const recovered = await experiment.recover();
			if (recovered.problem) return paused();
			return apply({ writer: tree, tx: experiment, head: recovered.head });
		});
	}

	return { read, write, localOrigin: o.localOrigin, complete: o.complete, validate: o.validate };
}
