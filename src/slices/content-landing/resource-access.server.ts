/** 덱·참고·테마가 같은 큐에서 같은 작업 공간과 편집 주체를 확인한다. */
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import { catchupActive } from './catchup.server.ts';
import { dropPending } from './drop.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner } from './experiment-owner.server.ts';
import type { LibraryPorts, ValidateWrite } from './ports.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import { refused } from './write-request.server.ts';
import type { WriterCheckout, WriterReadOnly } from './writer-guard.server.ts';
import type { WriteReport } from './write.wire.ts';

type Opening = { tx: WriteTransaction; writer: WriterCheckout } | null | undefined;
type Turn = (tx: WriteTransaction, live: WriterCheckout) => Promise<Response>;
type Service = {
	contentRoot: string;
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
type Reader = {
	readOnly(root: string): Promise<Response>;
	committed(site: Site, writable: boolean): Promise<Response>;
};

export const readOnly = () => refused(403, '읽기 전용입니다.');
const paused = () => refused(409, '외부 변경이나 중단 기록을 먼저 확인해 주세요.');
const missing = () => refused(404, '작업 공간을 찾지 못했습니다.');
const unavailable = () => refused(503, '현재 상태를 확인할 수 없습니다.');

export type ResourceAccess = ReturnType<typeof createResourceAccess>;
export function createResourceAccess(o: Service, listWorkspaces?: LibraryPorts['listWorkspaces']) {
	/** 목록에서 열 수 있다고 확인한 폴더만 읽는다. 주소의 이름으로 폴더를 만들지 않는다. */
	async function workspace(name: string) {
		const list = await listWorkspaces?.(o.contentRoot);
		if (!list) throw new Error('작업 공간 목록을 읽을 수 없습니다.');
		return list.workspaces.find((entry) => entry.openable && entry.name === name)?.path;
	}

	/** GET은 복구나 인수를 하지 않는다. 훅이 사라진 라이브도 처음 고정한 핸들로 읽는다. */
	async function read(name: string | undefined, reader: Reader) {
		const opened = await o.openingWriter;
		if (opened === undefined) return unavailable();
		return inWriteQueue(async () => {
			if (o.interrupted() || (name !== undefined && opened && dropPending(opened.writer, name))) return unavailable();
			const root = name === undefined ? o.contentRoot : await workspace(name);
			if (!root) return missing();
			if (opened === null) return reader.readOnly(root);
			const current = await opened.tx.inspect();
			if (current.problem && current.problem !== 'external') return unavailable();
			const live = await o.inspectWriter();
			if (name === undefined) {
				return reader.committed({ writer: opened.writer, tx: opened.tx, head: current.head }, !current.problem && !('message' in live));
			}
			if ('message' in live) return unavailable();
			const tree = await o.byName?.(live, name, 'inspect');
			if (!tree) return reader.readOnly(root);
			if ('message' in tree || tree.root !== root || mediaPending(tree) || catchupActive(tree)) return unavailable();
			if (tree.owner === 'files') return reader.readOnly(root);
			const tx = await openWriteTransaction(tree);
			const inspection = await tx.inspect();
			if (inspection.problem && inspection.problem !== 'external') return unavailable();
			return reader.committed({ writer: tree, tx, head: inspection.head }, !current.problem && !inspection.problem);
		}).catch(unavailable);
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
			const tree = await o.byName?.(live, name, 'inspect');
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
