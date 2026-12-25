/** 라이브 회차가 쓰기 차례를 잡기 전에, 기다림이 긴 통신을 마친다. 이름이 붙은 것은 아무것도 옮기지 않으므로 큐 밖에서 불러도 된다. */
import { readHead } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import type { SyncMedia, SyncObject } from './sync-flow.server.ts';
import { bindSync, tracking, type SyncSite, type SyncTarget } from './sync-refs.server.ts';
import { connect } from './sync-remote.server.ts';

/** silent면 원격이 방금 답하지 않았다. media는 차례 안의 회차가 쓸 매체 통로다. */
export type SyncAhead = { silent: boolean; media: SyncMedia };

/** 같은 매체가 두 커밋에 있어도 한 번만 나르는 일은 매체 저장소가 맡는다. */
async function objectsOf(site: SyncSite, media: SyncMedia, commits: readonly string[]): Promise<SyncObject[]> {
	const objects: SyncObject[] = [];
	for (const commit of commits) {
		const files = await readTransferFiles(site, commit);
		objects.push(...media.plan(files.media, files.library, files.decks, files.themes, files.carried));
	}
	return objects;
}

/**
 * 원격이 답하는지 묻고, 답하면 원격 main의 커밋과 회차가 쓸 매체를 미리 나른다. 연결만 받고 답하지 않는 원격이나 느린 회선을 큐 안에서
 * 기다리면 저장과 조회도 함께 기다린다. 나르지 못한 방향은 같은 실패를 곧바로 돌려주는 통로로 바꿔, 차례 안에서 다시 기다리지 않는다.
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
		return { silent: false, media };
	}
	let tip: string | null;
	try {
		tip = await git.observe('main');
		if (tip) await git.take(tip);
	} catch {
		return { silent: true, media };
	}
	if (!tip) return { silent: false, media };
	let incoming: SyncObject[];
	let outgoing: SyncObject[];
	try {
		incoming = await objectsOf(site, media, [tip]);
		outgoing = [...await objectsOf(site, media, [(await readHead(site)).text]), ...incoming];
	} catch {
		return { silent: false, media };
	}
	try {
		await media.download(incoming);
	} catch (error) {
		return { silent: false, media: { ...media, download: async () => { throw error; } } };
	}
	try {
		await media.upload(outgoing);
	} catch (error) {
		return { silent: false, media: { ...media, upload: async () => { throw error; } } };
	}
	return { silent: false, media };
}
