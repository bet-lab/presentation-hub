/**
 * 매체를 폴더로 주고받던 허브가 Git 원격으로 옮길 때 쓴다. 옮길 것을 먼저 보여 주고, 올리고, 되돌릴 때 원격에서 지운다.
 * 커밋, 작업 폴더, 기기의 매체 폴더와 지금까지 쓰던 폴더는 바꾸지 않는다. 서버가 도는 동안 불러도 된다.
 */
import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ReadCheckout } from './ports.ts';
import { openDeviceMediaStore } from './store-folder.server.ts';
import { batches, openGitMediaStore } from './store-git.server.ts';
import { MEDIA_FILE_LIMIT, MediaStoreUnavailable, type MediaObjectJson } from './store.server.ts';
import { transferReason } from './sync-stores.server.ts';
import { mediaTransferPlan, withoutCarried, type MediaFileJson } from './transfer-plan.server.ts';
import { brokenMedia, uploadMedia } from './transfer.server.ts';

const USAGE = [
	'쓰는 법(허브 폴더에서):',
	'  pnpm media:remote --content <내용 폴더> --remote <원격 이름>                 옮길 매체를 센다. 아무것도 바꾸지 않는다',
	'  pnpm media:remote --content <내용 폴더> --remote <원격 이름> --upload        원격에 없는 매체를 올리고 전부 확인한다',
	'  pnpm media:remote --content <내용 폴더> --remote <원격 이름> --remove <개수> 원격의 매체를 모두 지운다. 개수는 앞의 명령이 알린 수다'
].join('\n');

/** 브랜치의 지금 커밋에 등록한 매체의 메타·관계 파일과, 그 커밋이 바이트까지 담은 매체다. */
export type RegisteredMedia = (target: { root: string; commonDir: string; branch: string }) =>
	Promise<{ commit: string; files: readonly MediaFileJson[]; carried: ReadonlyMap<string, number> }>;
type Ports = { readCheckout: ReadCheckout; registered: RegisteredMedia };
/** 보여 주기만 하는 것이 기본이다. 지울 때는 개수를 적어야 한다. */
type Args = { content: string; remote: string; upload: boolean; remove: number | null };

/** 인자를 읽는다. 쓰는 법과 다르면 null이다. */
function readArgs(given: readonly string[]): Args | null {
	const values = new Map<string, string>();
	// pnpm이 스크립트 이름 뒤의 --를 그대로 넘길 수 있다.
	const args = given.filter((arg) => arg !== '--');
	for (let at = 0; at < args.length; at++) {
		const name = args[at];
		if (values.has(name)) return null;
		if (name === '--upload') values.set(name, '');
		else if (['--content', '--remote', '--remove'].includes(name) && args[at + 1] && !args[at + 1].startsWith('--')) values.set(name, args[++at]);
		else return null;
	}
	const [content, remote, remove] = ['--content', '--remote', '--remove'].map((name) => values.get(name));
	const upload = values.has('--upload');
	if (!content || !remote || (remove !== undefined && (upload || !/^[1-9]\d{0,8}$/.test(remove)))) return null;
	return { content, remote, upload, remove: remove === undefined ? null : Number(remove) };
}

const amount = (objects: readonly MediaObjectJson[]) =>
	`${objects.length}개, ${(objects.reduce((bytes, { size }) => bytes + size, 0) / 1024 / 1024).toFixed(1)} MiB`;

/** 이름만으로는 무엇인지 알 수 없으므로 형식과 크기를 함께 적는다. */
const named = (objects: readonly MediaObjectJson[]) =>
	objects.map(({ sha256, size, type }) => `  ${sha256}  ${type}  ${(size / 1024 / 1024).toFixed(1)} MiB`);

/** 상대 경로는 pnpm을 부른 폴더(INIT_CWD), 없으면 cwd 기준이다. 종료 코드는 0 마쳤다, 1 마치지 못했다, 2 쓰는 법이다. */
export async function mediaRemoteMain(args: readonly string[], env: NodeJS.ProcessEnv, cwd: string, ports: Ports): Promise<number> {
	const read = readArgs(args);
	if (!read) {
		console.error(USAGE);
		return 2;
	}
	try {
		return await run(read, env.INIT_CWD || cwd, ports);
	} catch (error) {
		if (error instanceof MediaStoreUnavailable) console.error('원격에 연결하지 못했습니다. 원격 이름과 GitHub 로그인, 인터넷 연결을 확인하세요.');
		else console.error(transferReason(error));
		return 1;
	}
}

/** 원격의 목록과 등록된 매체를 대조한 뒤, 요청한 경우에만 올리거나 지운다. */
async function run({ content, remote, upload, remove }: Args, base: string, { readCheckout, registered }: Ports): Promise<number> {
	const root = await realpath(resolve(base, content)).catch(() => { throw new Error('--content의 폴더를 열 수 없습니다. 경로를 확인하세요.'); });
	const checkout = await readCheckout(root);
	if (checkout?.branch !== 'main') throw new Error('main 브랜치를 체크아웃한 내용 저장소의 맨 위 폴더를 --content에 주세요.');
	const store = await openGitMediaStore(root, remote);
	const names = new Set(await store.list());
	if (remove !== null) {
		if (remove !== names.size) throw new Error(`지우지 않았습니다. 원격에 있는 매체는 ${names.size}개입니다. 이 수를 --remove에 적으세요.`);
		await store.remove([...names]);
		const left = (await store.list()).length;
		console.log(`원격의 매체 ${names.size - left}개를 지웠습니다. 커밋과 기기의 매체 폴더는 그대로입니다.`);
		if (left) throw new Error(`원격에 매체 ${left}개가 남았습니다. 지우는 사이에 바뀌었으면 다시 실행하세요.`);
		return 0;
	}

	const { commit, files, carried } = await registered({ root, commonDir: checkout.commonDir, branch: checkout.branch });
	const all = mediaTransferPlan(files);
	const plan = withoutCarried(all, carried);
	const device = await openDeviceMediaStore(root, readCheckout);
	const held = new Set<string>();
	for (const { sha256 } of plan) if (await device.has(sha256)) held.add(sha256);
	const large = plan.filter(({ sha256, size }) => !names.has(sha256) && size > MEDIA_FILE_LIMIT);
	const fits = plan.filter((object) => !large.includes(object));
	const broken = await brokenMedia(fits.filter(({ sha256 }) => held.has(sha256)), device);
	const missing = fits.filter(({ sha256 }) => !names.has(sha256));
	const absent = missing.filter(({ sha256 }) => !held.has(sha256));
	const differing = missing.filter(({ sha256 }) => broken.has(sha256));
	const ready = missing.filter(({ sha256 }) => held.has(sha256) && !broken.has(sha256));
	const others = names.size - (fits.length - missing.length);
	console.log([
		`main의 커밋 ${commit.slice(0, 12)}에 등록한 매체: ${amount(plan)}`,
		...(all.length > plan.length ? [`커밋이 파일까지 담고 있어 옮기지 않는 매체: ${all.length - plan.length}개`] : []),
		`원격에 있는 매체: ${names.size}개${others ? ` (이 커밋에 등록하지 않은 ${others}개 포함)` : ''}`,
		`올릴 매체: ${amount(ready)}`,
		...(large.length ? [`100 MiB를 넘어 올릴 수 없는 매체: ${amount(large)}`, ...named(large)] : []),
		...(absent.length ? [`원격에도 이 기기에도 없는 매체: ${amount(absent)}`, ...named(absent)] : []),
		...(differing.length ? [`이 기기의 파일이 기록과 다른 매체: ${amount(differing)}`, ...named(differing)] : [])
	].join('\n'));
	const refused = large.length + absent.length + differing.length;
	const rest = '넘는 것은 줄인 파일로 바꾸고, 없거나 다른 것은 온전한 파일을 가진 기기에서 이 명령을 실행하세요.';
	if (!upload) {
		if (ready.length) console.log('아무것도 바꾸지 않았습니다. 올리려면 --upload를 붙여 다시 실행하세요.');
		if (refused) throw new Error(`올릴 수 없는 매체가 ${refused}개 있습니다. ${rest}`);
		return 0;
	}
	let sent = 0;
	for (const batch of batches(ready)) {
		await uploadMedia(batch, { device, remote: store });
		sent += batch.length;
		console.log(`올리는 중: ${sent}/${ready.length}`);
	}
	// 앞서 올린 것을 기억하지 않는 창구로 다시 연다. 원격의 이름이 기기의 바이트에서 잰 이름과 모두 같은지 본다.
	const checked = fits.filter(({ sha256 }) => held.has(sha256) && !broken.has(sha256));
	await uploadMedia(checked, { device, remote: await openGitMediaStore(root, remote) });
	const unseen = plan.length - refused - checked.length;
	if (unseen) console.log(`원격에는 있고 이 기기에 온전한 파일이 없어 대조하지 못한 매체: ${unseen}개`);
	// 가진 것은 올려 둔다. 서로의 매체를 가진 두 기기가 상대가 먼저 올리기를 기다리지 않게 한다.
	if (refused) throw new Error(`올릴 수 있는 ${ready.length}개는 올렸고, 위의 ${refused}개는 올리지 못했습니다. ${rest}`);
	console.log(`마쳤습니다. 등록한 매체 ${plan.length}개가 모두 원격에 있습니다. 이 기기의 파일 ${checked.length}개와 대조해 같은 것을 확인했습니다.`);
	return 0;
}
