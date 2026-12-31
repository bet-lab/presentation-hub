/** 라이브 회차가 쓰기 차례를 잡기 전에, 기다림이 긴 통신을 마친다. 이름이 붙은 것은 아무것도 옮기지 않으므로 큐 밖에서 불러도 된다. */
import { readHead } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { logTransfer, type SyncMedia, type SyncObject } from './sync-flow.server.ts';
import { bindSync, tracking, type SyncSite, type SyncTarget, type Tips } from './sync-refs.server.ts';
import { connect } from './sync-remote.server.ts';

/**
 * silent면 원격이 방금 답하지 않았다. media는 차례 안의 회차가 쓸 매체 통로다. missed는 그 통로가 미리 나르지 않은 매체를 만나 멈췄는지다.
 * 그때의 결과는 버리고, 차례를 비운 뒤 다시 나른다.
 */
export type SyncAhead = { tip?: string; unchanged?: string; silent: boolean; media: SyncMedia; missed: () => boolean };

const notCarried = new Error('미리 나르지 않은 매체입니다.');
type Direction = 'download' | 'upload';
type Failure = { direction: Direction; error: unknown };

/**
 * 차례 안의 회차가 쓸 통로다. 미리 나른 목록(carried)에 없는 매체를 만나면 나르지 않고 멈춘다. 나르는 사이의 저장이나 다른 허브의 커밋이 더한
 * 것이라, 차례 안에서 나르면 저장이 기다린다. 나르다 실패한 방향은 같은 실패를 곧바로 돌려준다. 저장소에 닿지 못했으면 다시 날라도 같으므로
 * 새 매체가 있어도 그 실패로 끝낸다. last면 새 매체를 만나도 멈추지 않고 나른다.
 */
function through(media: SyncMedia, carried: readonly SyncObject[], last: boolean, failure?: Failure): Omit<SyncAhead, 'silent'> {
	const known = new Set(carried.map(({ sha256 }) => sha256));
	let missed = false;
	const passage = (direction: Direction) => async (objects: readonly SyncObject[]) => {
		const failed = failure?.direction === direction ? failure : null;
		if (failed && media.problem(failed.error) === 'offline') throw failed.error;
		if (!last && objects.some(({ sha256 }) => !known.has(sha256))) {
			missed = true;
			throw notCarried;
		}
		if (failed) throw failed.error;
		await media[direction](objects);
	};
	return {
		media: {
			...media, download: passage('download'), upload: passage('upload'),
			problem: (error) => error === notCarried ? 'offline' : media.problem(error)
		},
		missed: () => missed
	};
}

/** 커밋 하나가 쓰는 매체다. */
async function objectsOf(site: SyncSite, media: SyncMedia, commit: string): Promise<SyncObject[]> {
	const files = await readTransferFiles(site, commit);
	return media.plan(files.media, files.library, files.decks, files.themes, files.carried);
}

/**
 * 원격이 답하는지 묻고, 답하면 원격 main의 커밋과 회차가 쓸 매체를 미리 나른다. 연결만 받고 답하지 않는 원격이나 느린 회선을 큐 안에서
 * 기다리면 저장과 조회도 함께 기다린다. 나르지 못한 방향은 같은 실패를 곧바로 돌려주는 통로로 바꿔, 차례 안에서 다시 기다리지 않는다.
 * 어느 방향이 막히든 이 기기가 가진 것은 올려 둔다. 그러지 않으면 서로의 매체를 가진 두 허브가 함께 영영 기다린다.
 * 원격 설정, 추적 브랜치나 매체 정보가 잘못돼 여기서 멈춘 까닭은 큐 안의 회차가 판정한다. last는 회차가 더 다시 나르지 않을 때 참이다.
 */
export async function goAhead(target: SyncTarget, media: SyncMedia, last: boolean): Promise<SyncAhead> {
	let before: Tips;
	let site: SyncSite;
	let git: Awaited<ReturnType<typeof connect>>;
	try {
		site = await bindSync(target);
		before = await tracking(site);
		git = await connect(site);
	} catch {
		return { silent: false, ...through(media, [], last) };
	}
	let tip: string | undefined;
	let same: boolean;
	try {
		const tips = await git.tips();
		tip = tips.get('main');
		same = tips.size === before.size && [...tips].every(([key, value]) => before.get(key) === value);
		if (tip) await git.take(tip);
	} catch {
		return { silent: true, ...through(media, [], last) };
	}
	if (!tip) return { silent: false, ...through(media, [], last) };
	let incoming: SyncObject[];
	let own: SyncObject[];
	try {
		incoming = await objectsOf(site, media, tip);
		const head = (await readHead(site)).text;
		same &&= head === tip;
		own = head === tip ? incoming : await objectsOf(site, media, head);
	} catch {
		return { silent: false, ...through(media, [], last) };
	}
	const carried = [...own, ...incoming];
	const ended = (failure?: Failure): SyncAhead => ({ silent: false, ...through(media, carried, last, failure) });
	/** 가진 것을 올려 둔다. 올리지 못한 까닭은 로그에만 남기고, 저장소에 닿지 못했을 때만 그 실패를 돌려준다. */
	const offer = async (objects: readonly SyncObject[]): Promise<Failure | undefined> => {
		try {
			await media.offer(objects);
		} catch (error) {
			if (logTransfer(media, error) === 'offline') return { direction: 'upload', error };
		}
	};
	try {
		await media.download(incoming);
	} catch (error) {
		if (media.problem(error) !== 'offline') await offer(carried);
		return ended({ direction: 'download', error });
	}
	let failure: Failure | undefined;
	try {
		await media.upload(own);
	} catch (error) {
		const problem = media.problem(error);
		if (problem === 'offline') return { ...ended({ direction: 'upload', error }), tip };
		// 너무 큰 것만 남았으면 올리기는 연결하기 전에 멈춘다. 다른 허브가 그 매체를 뺐을 수 있으므로, 반영한 커밋으로 차례 안에서 다시 본다.
		if (problem !== 'oversize') failure = { direction: 'upload', error };
	}
	// 두 커밋을 합친 커밋은 원격 main의 매체도 쓴다. 라이브가 더는 쓰지 않아 올릴 수 없는 매체가 여기 남아 있어도 회차를 막지 않는다.
	const lost = await offer(incoming);
	return { ...ended(failure ?? lost), tip, ...(same && { unchanged: tip }) };
}
