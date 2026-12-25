/** 실험을 라이브에 합치면 달라질 것을 읽는다. 복구나 인수를 하지 않고, 승인할 때 확인할 태그를 함께 준다. */
import { gitText } from '../../platform/git.server.ts';
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import { inspectTree } from './browser-experiment.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { dropPending } from './drop.server.ts';
import { blockMessages, type ChangeBlock, type ChangesJson } from './experiment-changes.wire.ts';
import { compareCommits, crossedNames, type Comparison } from './experiment-compare.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner, ManagedExperiment } from './experiment-owner.server.ts';
import { validWorkspace } from './library.wire.ts';
import type { ReviewPorts } from './ports.ts';
import { unavailable, type ResourceAccess } from './resource-access.server.ts';
import { experimentName } from './sync-refs.server.ts';
import type { WriteTransaction } from './transaction.server.ts';
import { refused, responseHeaders } from './write-request.server.ts';
import type { WriterCheckout, WriterReadOnly } from './writer-guard.server.ts';

type Service = {
	contentRoot: string;
	openingWriter: Promise<{ tx: WriteTransaction } | null | undefined>;
	inspectWriter(): Promise<WriterCheckout | WriterReadOnly>;
	interrupted(): boolean;
	byName?: ExperimentOwner['byName'];
	access: ResourceAccess;
	review?: ReviewPorts;
};
/** 쓰기 차례 안에서 함께 정한 두 커밋과 태그다. 이 뒤의 읽기는 차례를 내주고 한다. */
type Seen = { root: string; live: string; head: string; tag: string; owner: 'hub' | 'files'; blocks: ChangeBlock[]; resolving: boolean };
type Owner = Seen['owner'];

const missing = () => refused(404, '작업 공간을 찾지 못했습니다.');
const headOf = (root: string) => gitText(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
const few = (names: readonly string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? ' 외 ' + (names.length - 3) + '곳' : '');

const bothMessage = (owner: Owner, names: readonly string[]) =>
	'라이브와 실험에서 같은 구간이나 그 구간의 장면, 테마를 다르게 고쳤습니다(' + few(names) + '). ' + blockMessages.both[owner];
const conflictMessage = (owner: Owner, base: string, paths: readonly string[]) => base
	? '라이브와 실험에서 고친 줄이 겹쳐 자동으로 합칠 수 없습니다(' + few(paths) + '). ' + blockMessages.both[owner]
	: '실험과 라이브의 공통 커밋이 없어 합칠 수 없습니다. 필요한 파일을 새 실험으로 옮기세요.';

/** 두 커밋을 합쳐 본 결과로 정하는 까닭이다. 목록과 합치는 차례가 같은 답을 내도록 함께 쓴다. */
function mergeBlocks({ base, decks, conflict }: Comparison, owner: Owner): ChangeBlock[] {
	const names = crossedNames(decks);
	return [
		...(names.length ? [{ code: 'both' as const, message: bothMessage(owner, names) }] : []),
		...(conflict ? [{ code: 'conflict' as const, message: conflictMessage(owner, base, conflict) }] : [])
	];
}

type Target = { root: string; name: string; live: string; head: string };

async function compare({ root, name, live, head }: Target, review: ReviewPorts, trial: boolean) {
	let failed = false;
	const found = await compareCommits(root, { live, head }, review, {
		trial,
		use: async (paths) => {
			// 작업 공간을 열지 못해도 덱의 변경은 보인다.
			const build = await review.build(name, paths).catch(() => null);
			failed = build?.failed ?? false;
			return build?.scenes ?? [];
		}
	});
	return { ...found, failed };
}

/**
 * 합치는 차례에서 다시 본다. 비교와 같은 말로 알리고, 막을 까닭이 없으면 null이다.
 * 쓰기 차례 안에서 작업 공간을 연다. 덱 저장도 그렇게 하며, 작업 공간을 여는 쪽은 쓰기 차례를 기다리지 않는다.
 */
export async function bothProblem(target: Target, owner: Owner, review: ReviewPorts) {
	return mergeBlocks(await compare(target, review, true), owner)[0]?.message ?? null;
}

export function createExperimentChanges(o: Service) {
	/** 링크나 서브모듈을 커밋해 쓰기 상태를 확인할 수 없어도 커밋끼리는 견준다. 그때는 태그를 주지 않아 승인할 수 없다. */
	async function managed(tx: WriteTransaction, live: WriterCheckout, tree: ManagedExperiment): Promise<Seen> {
		const [current, home] = await Promise.all([tx.inspect().catch(() => null), bindCheckout(live)]);
		const head = current?.head ?? await headOf(live.root);
		const seen = { root: tree.root, live: head, owner: tree.owner };
		const outside: ChangeBlock[] = current && !current.problem ? [] : [{ code: 'dirty', message: blockMessages.live }];
		if (mediaPending(tree)) {
			const blocks: ChangeBlock[] = [...outside, { code: 'dirty', message: blockMessages.media }];
			return { ...seen, head: await headOf(tree.root), tag: '', blocks, resolving: false };
		}
		const view = await inspectTree(home, head, tree).catch(() => null);
		if (!view) {
			const blocks: ChangeBlock[] = [...outside, { code: 'readonly', message: blockMessages.unknown }];
			return { ...seen, head: await headOf(tree.root), tag: '', blocks, resolving: false };
		}
		const { commit, dirty, parent } = view.body;
		return {
			...seen, head: commit, tag: view.tag, resolving: parent !== null, blocks: [
				...outside,
				...(dirty ? [{ code: 'dirty' as const, message: blockMessages.dirty[tree.owner] }] : []),
				...(parent ? [{ code: 'catchup' as const, message: blockMessages.catchup[tree.owner] }] : [])
			]
		};
	}

	/** 읽기 전용 허브와 직접 만든 워크트리는 커밋만 견준다. */
	async function readOnly(request: Request, name: string): Promise<Seen | Response> {
		const found: { root?: string } = {};
		const response = await o.access.read(request, name, {
			readOnly: async (root) => {
				found.root = root;
				return new Response(null);
			},
			// 확인하는 사이에 허브가 맡은 실험이 됐다.
			committed: async () => unavailable()
		});
		if (!response.ok || !found.root) return response;
		const [live, head] = await Promise.all([headOf(o.contentRoot), headOf(found.root)]);
		const blocks: ChangeBlock[] = [{ code: 'readonly', message: blockMessages.readonly }];
		return { root: found.root, live, head, tag: '', owner: 'files', blocks, resolving: false };
	}

	async function look(request: Request, name: string): Promise<Seen | Response> {
		const opened = await o.openingWriter;
		if (opened === undefined) return unavailable();
		const { byName } = o;
		if (opened && byName && experimentName(name)) {
			const seen = await inWriteQueue(async () => {
				const live = await o.inspectWriter();
				if (o.interrupted() || 'message' in live) return unavailable();
				if (dropPending(live, name)) return refused(409, '중단된 보관 작업을 먼저 복구하세요.');
				const tree = await byName(live, name);
				if (tree && 'message' in tree) return refused(409, '진행 중인 작업과 실험 등록 상태를 확인하세요.');
				return tree && managed(opened.tx, live, tree);
			}, request.signal);
			if (seen) return seen;
		}
		return readOnly(request, name);
	}

	async function read(request: Request, name: string, review: ReviewPorts): Promise<Response> {
		const seen = await look(request, name);
		if (seen instanceof Response) return seen;
		const { root, live, head, tag, owner, blocks, resolving } = seen;
		// 따라잡는 동안의 충돌은 이미 푸는 중이다.
		const trial = !!tag && !resolving;
		const { failed, ...found } = await compare({ root, name, live, head }, review, trial);
		if (failed) blocks.push({ code: 'build', message: blockMessages.build[owner] });
		if (trial) blocks.push(...mergeBlocks(found, owner));
		const { base, decks, outside } = found;
		const body: ChangesJson = { live, head, base, tag, owner, blocks, decks, outside };
		return Response.json(body, { headers: responseHeaders(tag || undefined) });
	}

	return async (request: Request, { name }: { name: string }): Promise<Response> => {
		if (request.method !== 'GET' && request.method !== 'HEAD') return refused(405, '허용하지 않는 요청입니다.');
		if (!o.review || !validWorkspace(name)) return missing();
		return read(request, name, o.review).catch(unavailable);
	};
}
