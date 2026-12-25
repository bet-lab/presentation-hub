/** 라이브 회차가 쓰기 차례를 잡기 전에, 기다림이 긴 통신을 마친다. 이름이 붙은 것은 아무것도 옮기지 않으므로 큐 밖에서 불러도 된다. */
import { readHead } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { logTransfer, type SyncMedia, type SyncObject } from './sync-flow.server.ts';
import { bindSync, tracking, type SyncSite, type SyncTarget } from './sync-refs.server.ts';
import { connect } from './sync-remote.server.ts';

/**
 * silent면 원격이 방금 답하지 않았다. media는 차례 안의 회차가 쓸 매체 통로다. stale은 나르는 사이에 라이브가 새 커밋으로 옮겨 갔는지
 * 알린다. 나르지 못했으면 다시 해도 같으므로 언제나 false다.
 */
export type SyncAhead = { silent: boolean; media: SyncMedia; stale: () => Promise<boolean> };

const settled = async () => false;

/** 커밋 하나가 쓰는 매체다. */
async function objectsOf(site: SyncSite, media: SyncMedia, commit: string): Promise<SyncObject[]> {
	const files = await readTransferFiles(site, commit);
	return media.plan(files.media, files.library, files.decks, files.themes, files.carried);
}

/**
 * 원격이 답하는지 묻고, 답하면 원격 main의 커밋과 회차가 쓸 매체를 미리 나른다. 연결만 받고 답하지 않는 원격이나 느린 회선을 큐 안에서
 * 기다리면 저장과 조회도 함께 기다린다. 나르지 못한 방향은 같은 실패를 곧바로 돌려주는 통로로 바꿔, 차례 안에서 다시 기다리지 않는다.
 * 다른 허브가 올릴 매체를 기다리게 되면 이 기기가 가진 것부터 올린다. 그러지 않으면 서로의 매체를 가진 두 허브가 함께 영영 기다린다.
 * 원격 설정, 추적 브랜치나 매체 정보가 잘못돼 여기서 멈춘 까닭은 큐 안의 회차가 판정한다.
 */
export async function goAhead(target: SyncTarget, media: SyncMedia): Promise<SyncAhead> {
	let site: SyncSite;
	let git: Awaited<ReturnType<typeof connect>>;
	try {
		site = await bindSync(target);
		await tracking(site);
		git = await connect(site);
	} catch {
		return { silent: false, media, stale: settled };
	}
	const failing = (direction: 'download' | 'upload', error: unknown): SyncAhead =>
		({ silent: false, media: { ...media, [direction]: async () => { throw error; } }, stale: settled });
	let tip: string | null;
	try {
		tip = await git.observe('main');
		if (tip) await git.take(tip);
	} catch {
		return { silent: true, media, stale: settled };
	}
	if (!tip) return { silent: false, media, stale: settled };
	let head: string;
	let incoming: SyncObject[];
	let own: SyncObject[];
	try {
		head = (await readHead(site)).text;
		incoming = await objectsOf(site, media, tip);
		own = await objectsOf(site, media, head);
	} catch {
		return { silent: false, media, stale: settled };
	}
	try {
		await media.download(incoming);
	} catch (error) {
		// 가진 것을 올리지 못한 까닭은 로그에만 남긴다. 회차의 결과는 기다리는 매체다.
		if (media.problem(error) === 'absent') await media.offer([...own, ...incoming]).catch((cause: unknown) => logTransfer(media, cause));
		return failing('download', error);
	}
	try {
		await media.upload(own);
	} catch (error) {
		return failing('upload', error);
	}
	try {
		// 두 커밋을 합친 커밋이 쓸 수 있는 매체도 확인해 둔다. 라이브가 더는 쓰지 않아 올릴 수 없는 매체가 여기 남아 있어도 회차를 막지 않는다.
		await media.offer(incoming);
	} catch (error) {
		if (media.problem(error) === 'offline') return failing('upload', error);
	}
	return { silent: false, media, stale: async () => (await readHead(site)).text !== head };
}
