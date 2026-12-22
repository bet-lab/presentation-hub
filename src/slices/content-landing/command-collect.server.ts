/** 수집과 인코딩은 큐 밖에서 한다. 허브가 고정한 계획을 로컬에서도 확인한 뒤에만 파일을 설치한다. */
import { randomBytes } from 'node:crypto';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import { pendingCollection, placeCollection, proposal, snapshotId, stageCollection } from './collect-files.server.ts';
import { HUB_COLLECT_PATH, readCollectCommand, readCollectReply, type CollectCommand } from './collect.wire.ts';
import { commandCheckout } from './command-checkout.server.ts';
import { readCommandBody } from './command-response.server.ts';
import { collectionToResume } from './command-status.server.ts';
import { collectionClient } from './command.server.ts';
import { readLibraryFiles } from './committed-files.server.ts';
import type { CollectPlan } from './experiment-media.wire.ts';
import { treeOf } from './objects.server.ts';
import type { LibraryFile } from './ports.ts';

export type CollectOptions = { cwd: string; env: NodeJS.ProcessEnv; server?: string };
export type CollectSnapshot = { root: string; commit: string; files: LibraryFile[] };
type Send = Awaited<ReturnType<typeof collectionClient>>;
const uncertain = (action?: CollectCommand['action']) => new Error(
	'수집 결과를 확인하지 못했습니다. 작업 파일과 Git 관리 폴더의 수집 기록을 보존하고 hub status로 현재 커밋과 변경을 확인하세요.' +
	(action === 'seal' ? ' 재개 명령이 표시되면 입력 경로 대신 --resume을 쓰세요.' : '')
);
const stale = () => new Error('작업 사본이 달라졌습니다. hub status로 저장 상태를 확인하세요.');

async function request(send: Send, input: CollectCommand, rejected?: () => void) {
	const command = readCollectCommand(input);
	if (!command) throw stale();
	const response = await send(HUB_COLLECT_PATH, command).catch(() => null);
	const result = response && await readCommandBody(response, 8192, readCollectReply).catch(() => null);
	if (!response || !result || result.state === 'unknown') throw uncertain(input.action);
	if (result.state === 'rejected' && response.status >= 400 && response.status < 500) {
		rejected?.();
		throw new Error('수집 요청이 거절됐습니다. ' + result.message.replace(/[\p{Cc}\p{Cf}]/gu, ' '));
	}
	if (response.status !== 200 || result.state === 'rejected') throw uncertain(input.action);
	return result;
}

async function open({ cwd, env, server }: CollectOptions) {
	const here = await commandCheckout(cwd, env).catch(() => null);
	if (!here || here.branch === 'main') throw new Error('hub try로 받은 작업 사본에서 실행하세요.');
	const send = await collectionClient(server ?? env.HUB_SERVER);
	const site = await bindCheckout(here);
	const { branch, checkout } = here;
	return { site, send, branch, checkout };
}

type Client = Awaited<ReturnType<typeof open>> & { token: string };

async function saved(site: Checkout, commit: string) {
	if ((await readHead(site)).text !== commit || pendingCollection(site)) throw uncertain();
	return { commit };
}

async function apply({ send, site, branch, checkout, token }: Client, digest: string, mode: 'start' | 'resume' | 'rollback') {
	const base = { branch, checkout, token };
	const head = await readHead(site);
	const before = await treeOf(site, head);
	const place = (reverse: boolean) => {
		const record = pendingCollection(site);
		if (!record || record.token !== token || record.digest !== digest || record.base !== head.text ||
			record.rollback !== reverse || head.text !== checkout.commit) throw uncertain();
		placeCollection(site, record, proposal(site, record), before);
	};
	const cancel = async () => {
		place(true);
		if ((await request(send, { ...base, action: 'cancel' })).state !== 'ready') throw uncertain();
	};
	if (mode === 'rollback') {
		await cancel();
		throw new Error('중단된 수집을 취소하고 기존 파일을 복원했습니다.');
	}
	try {
		if ((await readHead(site)).text !== head.text) throw stale();
		place(false);
		const result = await request(send, { ...base, action: 'finish' });
		if (result.state !== 'saved') throw uncertain();
		return await saved(site, result.commit);
	} catch (error) {
		// ref가 이미 옮겨졌거나 응답을 잃었다면 클라이언트가 임의로 되돌리지 않는다.
		if (mode === 'resume' || (await readHead(site)).text !== head.text) throw uncertain();
		const result = await request(send, { ...base, action: 'rollback' });
		if (result.state !== 'rollback') throw uncertain();
		await cancel();
		throw new Error('수집을 저장하지 못해 기존 파일을 복원했습니다.', { cause: error });
	}
}

export async function collectReferences(
	options: CollectOptions, prepare: (snapshot: CollectSnapshot) => Promise<CollectPlan>
): Promise<{ commit: string }> {
	const client = await open(options);
	const { site, send, branch, checkout } = client;
	const token = randomBytes(16).toString('hex');
	const base = { branch, checkout, token };
	const current = await request(send, { action: 'snapshot', ...base });
	if (current.state !== 'snapshot') throw uncertain();
	const head = await readHead(site);
	const before = await treeOf(site, head);
	const check = async () => {
		if (head.text !== checkout.commit || (await readHead(site)).text !== head.text ||
			pendingCollection(site) || snapshotId(site, before) !== current.snapshot) throw stale();
	};
	await check();
	const files = await readLibraryFiles(site, head.text);
	const plan = await prepare({ root: site.root, commit: head.text, files });
	await check();
	const { digest, discard } = stageCollection(site, token, plan, before);
	// 승인 응답만 끊어졌으면 서버가 아직 읽고 있을 수 있다. 명시적으로 거절된 대기 파일만 버린다.
	const result = await request(send, { action: 'seal', ...base, snapshot: current.snapshot, digest }, () => {
		if (pendingCollection(site)?.token !== token) discard();
	});
	if (result.state !== 'ready') throw uncertain();
	return apply({ ...client, token }, digest, 'start');
}

/** 재촬영·재측정하지 않고 처음에 승인한 계획을 쓴다. 이미 옮긴 커밋이면 서버가 인덱스만 복구한다. */
export async function resumeCollection(options: CollectOptions): Promise<{ commit: string }> {
	const client = await open(options);
	const { site, send, branch, checkout } = client;
	// 별도 편집이 있으면 설치나 취소, 커밋 뒤의 인덱스 복구를 요청하기 전에 멈춘다.
	const recovery = await collectionToResume(site, checkout.commit);
	if (!recovery) throw new Error('이어 갈 수집 기록이 없습니다. hub status로 현재 커밋을 확인하세요.');
	if ('message' in recovery) throw new Error(recovery.message);
	const { token, digest } = recovery;
	const response = await request(send, { action: 'resume', branch, checkout, token });
	if (response.state === 'saved') return saved(site, response.commit);
	if (response.state !== 'ready' && response.state !== 'rollback') throw uncertain();
	return apply({ ...client, token }, digest, response.state === 'rollback' ? 'rollback' : 'resume');
}
