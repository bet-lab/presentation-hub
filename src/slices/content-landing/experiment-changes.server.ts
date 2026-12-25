/** 실험을 라이브에 합치면 달라질 것을 읽는다. 복구나 인수를 하지 않고, 승인할 때 확인할 태그를 함께 준다. */
import { gitText } from '../../platform/git.server.ts';
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import { inspectTree } from './browser-experiment.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { dropPending } from './drop.server.ts';
import type { ChangeBlock, ChangesJson } from './experiment-changes.wire.ts';
import { compareCommits, crossedNames, type Comparison } from './experiment-compare.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner, ManagedExperiment } from './experiment-owner.server.ts';
import { mergeCommits } from './land-merge.server.ts';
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

/** 무엇을 하면 풀리는지는 실험을 누가 맡았는지에 따라 다르다. 명령이나 실험 관리의 단추 이름을 그대로 적는다. */
const blockMessages = {
	live: '라이브에 허브 밖에서 고친 파일이 있습니다. 라이브의 덱 목록에서 그 변경을 받아들이거나 버리세요.',
	media: '매체를 넣던 작업이 끝나지 않았습니다. 작업 사본에서 같은 hub media add를 다시 실행하세요.',
	unknown: '실험의 저장 상태를 확인하지 못했습니다. 작업 사본에서 hub status로 확인하세요.',
	readonly: '이 허브에서는 합칠 수 없는 작업 공간입니다. 쓰기가 켜진 허브에서 hub land로 합치세요.',
	dirty: {
		files: '아직 저장하지 않은 파일 변경이 있습니다. 자동 저장을 기다리거나 작업 사본에서 hub save를 실행하세요.',
		hub: '실험의 작업 사본에 허브 밖에서 고친 파일이 있습니다. 그 파일을 되돌린 뒤 다시 확인하세요.'
	},
	catchup: {
		files: '라이브를 따라잡는 중입니다. hub resolve로 충돌을 확정하고 hub save를 실행하거나, hub catchup --abort로 중단하세요.',
		hub: '라이브를 따라잡는 중입니다. 실험 관리에서 충돌을 풀고 「해결 내용 저장」을 누르거나 「따라잡기 중단」을 누르세요.'
	},
	build: {
		files: '실험의 마지막 빌드가 실패했습니다. hub status로 오류를 확인하고 고친 뒤 hub save를 실행하세요.',
		hub: '실험의 마지막 빌드가 실패했습니다. 실험 관리에서 「파일 편집자에게 인계」를 눌러 장면이나 테마를 고치게 하세요.'
	},
	both: {
		files: '작업 사본에서 hub catchup으로 라이브를 받아 어느 쪽을 쓸지 정하세요.',
		hub: '실험 관리에서 「라이브 따라잡기」를 눌러 어느 쪽을 쓸지 정하세요.'
	}
};
const bothMessage = (owner: Owner, names: readonly string[]) =>
	'라이브와 실험에서 같은 구간을 다르게 고쳤습니다(' + few(names) + '). ' + blockMessages.both[owner];
const conflictMessage = (owner: Owner, { base, crossed }: Comparison) => base
	? '라이브와 실험에서 고친 줄이 겹쳐 자동으로 합칠 수 없습니다(' + few(crossed) + '). ' + blockMessages.both[owner]
	: '실험과 라이브의 공통 커밋이 없어 합칠 수 없습니다. 필요한 파일을 새 실험으로 옮기세요.';

/** 합치는 차례에서 다시 본다. 비교와 같은 말로 알리고, 남은 구간이 없으면 null이다. */
export async function bothProblem(root: string, commits: { live: string; head: string }, owner: Owner, review: ReviewPorts) {
	const names = crossedNames((await compareCommits(root, commits, review)).decks);
	return names.length ? bothMessage(owner, names) : null;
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
		let failed = false;
		const found = await compareCommits(root, { live, head }, review, async (paths) => {
			// 작업 공간을 열지 못해도 덱의 변경은 보인다.
			const build = await review.build(name, paths).catch(() => null);
			failed = build?.failed ?? false;
			return build?.scenes ?? [];
		});
		const names = crossedNames(found.decks);
		const add = (code: ChangeBlock['code'], message: string) => blocks.push({ code, message });
		if (failed) add('build', blockMessages.build[owner]);
		// 따라잡는 동안의 충돌은 이미 푸는 중이다. 한쪽만 나아갔으면 시험 병합 없이도 합쳐진다.
		if (tag && !resolving) {
			if (names.length) add('both', bothMessage(owner, names));
			if (found.base !== live && found.base !== head &&
				(await mergeCommits({ root, ours: live, theirs: head })).problem) add('conflict', conflictMessage(owner, found));
		}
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
