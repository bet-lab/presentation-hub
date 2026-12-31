/** 덱·참고·테마가 같은 작업 공간과 편집 주체를 확인한다. 쓰기는 모두 큐에 서고, 조회도 쓰기와 겹치지 않으면 큐에서 확인한다. */
import { lstatSync } from 'node:fs';
import { basename, join } from 'node:path';
import { lap } from '../../platform/laps.server.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { inWriteQueue, queueTurn } from '../../platform/write-queue.server.ts';
import { catchupActive } from './catchup.server.ts';
import { dropPending } from './drop.server.ts';
import { withFailureLog } from './failure-log.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner, ManagedExperiment } from './experiment-owner.server.ts';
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
	/** 쓰기가 차례를 기다리거나 도는 중이다. */
	busy(): boolean;
	/** 라이브에 검토할 변경이나 중단 기록이 없다고 마지막 대조가 확인했다. */
	clean(): boolean;
	byName?: ExperimentOwner['byName'];
	authorize(apply: Turn, liveDeck: boolean): Promise<Response>;
	validate: ValidateWrite;
	complete(before: string, report: WriteReport, name?: string): Response;
};
type Site = { writer: WriterCheckout; tx: WriteTransaction; head: string };
/** 파일로 고치는 실험의 차례다. 허가와 중단 기록은 이미 확인했다. */
type FilesTurn = (tree: ManagedExperiment) => Promise<Response>;
/** held는 쓸 수 있는 곳이 외부 변경 때문에 잠시 잠겼다는 뜻이다. 풀려도 알림이 없으므로 화면이 다시 읽어 확인한다. */
export type Access = { writable: boolean; held: 'live' | 'experiment' | null };
/** 대조를 마친 곳. 거절, 파일을 그대로 읽을 폴더, 커밋에서 읽을 자리 가운데 하나다. */
type Place = { refuse: () => Response } | { root: string; owner?: 'files' } | { site: Site; access: Access };
type Reader = {
	/** 실패했을 때 로그에 적을 조회의 종류다. */
	kind: string;
	/**
	 * 커밋만 읽어 답하는 자료의 이름이다. 라이브에서는 다른 자료를 쓰는 동안 줄을 서지 않는다. 같은 이름을 먼저 저장하고 있으면 그 결과를
	 * 기다린다. 저장의 응답을 잃은 화면이 이 조회로 저장됐는지 판단하기 때문이다. 이름이 없으면 늘 줄을 선다.
	 */
	resource?: string;
	/** 요청이 온 때의 변경 알림 판이다. */
	revision?(): string | undefined;
	/** 서버가 파일 편집자의 관리 실험으로 확인한 폴더에만 owner를 준다. */
	readOnly(root: string, owner?: 'files'): Promise<Response>;
	committed(site: Site, access: Access): Promise<Response>;
};

/** 한 화면이 함께 보낸 조회는 몇 ms 사이로 도착한다. 대조는 0.2~0.4초라 그만큼 기다려 한 번에 모으는 편이 빠르다. */
const GATHER_MS = 10;

export const readOnly = () => refused(403, '읽기 전용입니다.');
const paused = () => refused(409, '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.');
const missing = () => refused(404, '실험을 찾지 못했습니다.');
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

/** 조회와 저장 시마다 허브의 쓰기 자격과 사본의 편집 주체를 확인한다. */
export function createResourceAccess(o: Service) {
	/** 라이브에 저장하려고 기다리거나 저장하는 중인 요청마다 바꿀 자료의 이름이다. */
	const saving = new Set<{ resources: readonly string[] }>();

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

	/** 작업 공간의 실제 경로와 관리 기록이 맞을 때만 파일 편집자를 표시한다. */
	async function inspect(opened: Exclude<Opening, undefined>, name: string | undefined): Promise<Place> {
		if (o.interrupted() || (name !== undefined && opened && dropPending(opened.writer, name))) return { refuse: unavailable };
		const root = name === undefined ? o.contentRoot : await workspace(name);
		if (!root) return { refuse: missing };
		if (opened === null) return await settled(name, root) ? { root } : { refuse: unavailable };
		const current = await opened.tx.inspect();
		if (current.problem && current.problem !== 'external') return { refuse: unavailable };
		const live = await o.inspectWriter();
		if (name === undefined) {
			const allowed = !('message' in live);
			return {
				site: { writer: opened.writer, tx: opened.tx, head: current.head },
				access: { writable: allowed && !current.problem, held: allowed && current.problem ? 'live' : null }
			};
		}
		if ('message' in live) return { refuse: unavailable };
		const tree = await o.byName?.(live, name);
		if (!tree) return { root };
		if ('message' in tree || tree.root !== root || mediaPending(tree) || catchupActive(tree)) return { refuse: unavailable };
		if (tree.owner === 'files') return { root, owner: tree.owner };
		const tx = await openWriteTransaction(tree);
		const inspection = await tx.inspect();
		if (inspection.problem && inspection.problem !== 'external') return { refuse: unavailable };
		// 라이브가 멈추면 실험의 저장도 멈춘다. 둘 다 바뀌었으면 라이브부터 풀어야 한다.
		const held = current.problem ? 'live' : inspection.problem ? 'experiment' : null;
		return { site: { writer: tree, tx, head: inspection.head }, access: { writable: held === null, held } };
	}

	/** 마지막 조회가 한 대조. began은 그것을 시작한 때의 도착 번호, turn은 마지막으로 쓴 차례다. */
	let last: { name: string | undefined; began: number; turn: number; place: Place } | undefined;
	let arrivals = 0;

	/**
	 * 화면 하나가 조회 여럿을 함께 보낸다. 같은 곳을 읽으려고 이어서 기다린 조회는 앞 조회의 대조를 함께 쓴다. 대조를 시작하기 전에 도착한
	 * 조회만 그렇게 한다. 늦게 온 조회는 그사이의 변경을 물은 것일 수 있다. 사이에 쓰기나 다른 일이 돌았으면 새로 대조한다.
	 */
	async function placeFor(arrived: number, opened: Exclude<Opening, undefined>, name: string | undefined): Promise<Place> {
		const turn = queueTurn();
		if (last && last.name === name && arrived <= last.began && last.turn + 1 === turn) {
			last.turn = turn;
			return last.place;
		}
		last = undefined;
		await delay(GATHER_MS);
		const began = arrivals;
		const place = await inspect(opened, name);
		last = { name, began, turn, place };
		return place;
	}

	/** 대조를 마친 곳의 조회에 필요한 정보만 넘긴다. */
	async function answer(place: Place, reader: Reader) {
		if ('refuse' in place) return place.refuse();
		return 'root' in place ? reader.readOnly(place.root, place.owner) : reader.committed(place.site, place.access);
	}

	/**
	 * 쓰기가 기다리거나 도는 동안 라이브의 커밋 하나에서 답한다. 브랜치는 검사를 마친 커밋으로만 한 번에 옮겨지므로 어느 순간의 HEAD나 온전한
	 * 판이다. 그동안 보이는 기록과 잠금은 그 쓰기의 것이라 중단으로 치지 않는다. 쓰기 가능 여부는 마지막 대조의 값이고, 실제 저장은 시작할 때
	 * 다시 대조한다. 끊긴 반영이 남았거나, 마지막 대조가 깨끗하지 않았거나, 허가를 확인하지 못하면 null을 돌려주어 줄을 서게 한다.
	 */
	async function alongside(opened: Opening, name: string | undefined, { resource, committed }: Reader) {
		if (name !== undefined || !opened || resource === undefined || !o.busy() || o.interrupted() || !o.clean() ||
			[...saving].some(({ resources }) => resources.includes(resource))) return null;
		try {
			if ('message' in await o.inspectWriter()) return null;
			const { writer, tx } = opened;
			return await committed({ writer, tx, head: await tx.head() }, { writable: true, held: null });
		} catch {
			return null;
		}
	}

	/** GET은 복구나 인수를 하지 않는다. 훅이 사라진 라이브도 처음 고정한 핸들로 읽는다. 기다리다 끊긴 요청은 읽지 않는다. */
	async function read({ signal }: Request, name: string | undefined, reader: Reader) {
		// 조회를 끝낸 뒤의 판을 붙이면 그 사이에 온 변경까지 읽었다고 오인한다. 차례를 기다린 뒤의 판도 쓰지 않는다. 화면이 함께 보낸
		// 다른 조회는 먼저 답을 받아, 기다리는 동안 온 변경을 담지 못했을 수 있다.
		const revision = reader.revision?.();
		const arrived = ++arrivals;
		const opened = await o.openingWriter;
		if (opened === undefined) return unavailable();
		const stamp = (response: Response) => {
			if (revision) response.headers.set('X-Hub-Event-Revision', revision);
			return response;
		};
		const early = await alongside(opened, name, reader);
		if (early) return stamp(early);
		return inWriteQueue(() => withFailureLog(reader.kind, async () =>
			stamp(await answer(await placeFor(arrived, opened, name), reader))
		), signal).catch(unavailable);
	}

	/**
	 * resources에는 이 저장이 바꿀 자료를 모두 적는다. 빠뜨리면 저장이 끝나기 전의 판을 저장 결과로 알린다. 새 파일만 더하는 저장은 files를
	 * 주어 파일로 고치는 실험에도 쓴다. files가 없으면 그런 실험은 거절한다.
	 */
	async function write(name: string | undefined, resources: readonly string[], apply: (site: Site) => Promise<Response>, files?: FilesTurn) {
		const entry = { resources };
		if (name === undefined) saving.add(entry);
		try {
			return await save(name, resources, apply, files);
		} finally {
			saving.delete(entry);
		}
	}

	async function save(name: string | undefined, resources: readonly string[], apply: (site: Site) => Promise<Response>, files?: FilesTurn) {
		if (await o.openingWriter === undefined) return unavailable();
		return o.authorize(async (tx, live) => {
			const current = await lap('recover', () => tx.recover());
			// 라이브의 외부 변경은 허브가 맡은 실험의 저장만 멈춘다. 파일로 고치는 실험은 스스로 저장한다.
			if (current.problem && (current.problem !== 'external' || name === undefined)) return paused();
			if (name === undefined) return apply({ writer: live, tx, head: current.head });
			if (dropPending(live, name)) return paused();
			const root = await workspace(name);
			if (!root) return missing();
			const tree = await o.byName?.(live, name);
			if (!tree || 'message' in tree || tree.root !== root || (tree.owner === 'files' && !files)) return readOnly();
			if (mediaPending(tree) || catchupActive(tree)) return paused();
			if (tree.owner === 'files' && files) return files(tree);
			if (current.problem) return paused();
			const experiment = await openWriteTransaction(tree);
			const recovered = await lap('recover', () => experiment.recover());
			if (recovered.problem) return paused();
			return apply({ writer: tree, tx: experiment, head: recovered.head });
		}, name === undefined && resources.some((path) => path.startsWith('decks/')));
	}

	/**
	 * 콘텐츠를 바꾸지 않고 기기에만 적는 일의 자격과 자리다. 도는 쓰기를 기다리지 않는다. 덱을 바꾸지 않으므로 파일 편집자에게 인계한
	 * 작업 공간도 볼 수 있으면 된다. 매체는 작업 공간의 것도 같은 저장소의 기기 폴더에 둔다.
	 */
	async function outside(name: string | undefined) {
		const opened = await o.openingWriter;
		if (opened === undefined) return unavailable();
		const live = await o.inspectWriter();
		if ('message' in live) return readOnly();
		const root = name === undefined ? live.root : await workspace(name);
		return root ? { root, commonDir: live.commonDir } : missing();
	}

	async function workspaces() {
		if (!o.listWorkspaces) return [];
		const list = await o.listWorkspaces(o.contentRoot);
		if (!list) throw new Error('실험 목록을 읽을 수 없습니다.');
		return list.workspaces.filter((entry) => entry.openable);
	}

	return { read, write, outside, workspaces, localOrigin: o.localOrigin, complete: o.complete, validate: o.validate };
}
