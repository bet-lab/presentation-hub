/** 라이브 쓰기 큐 안에서만 실험을 만들고 소유권을 확인한다. 작업 공간으로 보이는 것만으로는 관리하지 않는다. */
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import { devNull } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { rememberLocation, sameLocation } from './record-location.server.ts';
import { bindCheckout, checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import {
	clearCreation, creationNames, discardCreation, folderIdentity, folderName, managedFolder as directory, readCreation, recordCreation,
	type Creation
} from './experiment-creation.server.ts';
import { conflictStem, excludeLocalOutputs, forConflict, originOf, receivedCommit, type Origin } from './experiment-origin.server.ts';
import { editorLinks, initialCommit } from './experiment-setup.server.ts';
import { advances, difference, readIndex, treeOf } from './objects.server.ts';
import { pendingRestore } from './restore-batch.server.ts';
import { compareDisk, publishFile, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import {
	bindWriter, confirmWriter, prepareWriter, recheckWriter, type WriterCheckout, type WriterPorts, type WriterReadOnly
} from './writer-guard.server.ts';

/** 접근을 거절한 까닭은 그대로 알려도 되지만 Git 오류의 원문은 알리지 않는다. */
const refused = Symbol('실험을 열 수 없습니다.');
export function experimentRefusal(cause: unknown): string | null {
	return cause instanceof Error && cause.cause === refused ? cause.message : null;
}

/** 두 주체 모두 커밋은 서버가 맡는다. files는 에이전트가 파일을 고치는 경우다. */
export type ManagedExperiment = WriterCheckout & { name: string; owner: 'files' | 'hub' };

/** 허가받은 원본과 거기에 연결한 실제 작업 사본만 같은 소유 기록을 쓴다. */
const ownership = new WeakMap<WriterCheckout | Checkout, () => void>();

/** 파일·기록을 바꾸기 직전에는 마지막 Git 조회 중 일어난 인계도 확인한다. */
export function confirmExperiment(site: Checkout): void {
	confirmWriter(site);
	ownership.get(site)?.();
}

/** 관리 실험은 Git 경로만 따로 확인한 핸들로 쓸 수 없다. 인계 때 대조한 소유 기록도 필요하다. */
export async function bindExperiment(target: WriterCheckout): Promise<Checkout> {
	const site = await bindWriter(target);
	const confirm = ownership.get(target);
	if (confirm) {
		confirm();
		ownership.set(site, confirm);
	} else if ('owner' in target || (valid(target.branch) && record(site, target.branch) !== null)) {
		throw new Error('실험의 편집 주체를 다시 확인해 주세요.');
	}
	return site;
}

/** prepare는 새 작업 사본에 의존성을 설치하고 설치하지 못하면 false를 준다. resolving은 손상된 기록을 충돌 해결 중으로 세지 않고 실패해야 한다. */
export type ExperimentOwnerPorts = WriterPorts & {
	prepare(root: string): Promise<boolean>;
	resolving(tree: WriterCheckout): Promise<boolean>;
};

/** 직접 만든 브랜치의 반영을 허용하는 null과, 관리 기록이 있으나 쓸 수 없는 거절을 구별한다. */
type Lookup = ManagedExperiment | WriterReadOnly | null;

/** 화면에서 보았던 실험을 다시 대조한다. 새 실험을 만드는 경우만 previous가 없다. */
type Approval = { live: string; previous: null | { registration: string; revision: string; commit: string } };

/** 호출자는 매번 같은 큐에서 허가받은 라이브 핸들을 넘긴다. 조회는 손상된 실험을 인수하지 않는다. */
export type ExperimentOwner = {
	take(live: WriterCheckout, name: string, owner?: ManagedExperiment['owner'], approved?: Approval): Promise<ManagedExperiment | WriterReadOnly>;
	createShared(live: WriterCheckout, name: string, commit: string): Promise<ManagedExperiment>;
	createConflict(live: WriterCheckout, commit: string): Promise<ManagedExperiment>;
	byName(live: WriterCheckout, name: string): Promise<Lookup>;
	byBranch(live: WriterCheckout, branch: string): Promise<Lookup>;
	list(live: WriterCheckout): Promise<ManagedExperiment[]>;
};

/** 주소와 짧은 로컬 브랜치에 같은 이름을 쓴다. Git의 경로·리비전 표현을 허용하지 않는다. */
function valid(name: string): boolean {
	return typeof name === 'string' && name !== 'main' && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

/** 등록이 사라져도 관리 중이던 이름이 무관리 브랜치로 바뀌지 않게 공용 Git 폴더에 보관한다. */
function registry(live: Checkout): string {
	return join(live.commonDir, 'presentation-hub-experiments');
}

/** 등록 파일 안에서 경로를 꺼내 쓰지 않는다. 확인한 실제 체크아웃에서 만든 경로와 식별값으로만 대조한다. */
function encoded(live: Checkout, site: Checkout, value: string, origin?: Origin): string {
	return JSON.stringify({
		version: 1, live: live.root, source: live.identity, root: site.root, ref: site.ref,
		admin: site.gitDir, identity: site.identity, created: lstatSync(site.gitDir, { bigint: true }).birthtimeNs.toString(), owner: value,
		kind: origin?.kind, commit: origin?.commit.text
	});
}

/** 소유 기록 원문은 수집·버리기의 증거이기도 하다. 다시 쓰지 않고 두 위치만 검증한 뒤 나머지를 원문 그대로 견준다. */
function registeredAs(raw: string | null, live: Checkout, site: Checkout, value: string, origin?: Origin, original = site.root) {
	if (!raw) return false;
	const { source, identity } = JSON.parse(raw);
	return sameLocation(live, source) && sameLocation(site, identity, original) &&
		(source === live.identity && identity === site.identity || source.split(':')[0] === identity.split(':')[0]) &&
		raw === encoded({ ...live, identity: source }, { ...site, root: original, identity }, value, origin);
}

/** 링크와 해석할 수 없는 파일은 부재가 아니다. 깨진 기록은 덮어쓰지 않는다. */
function record(live: Checkout, name: string): string | null {
	checkAnchor(live);
	if (!directory(registry(live))) return null;
	const file = regularFile(join(registry(live), name));
	return file ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes) : null;
}

/** 서버가 확인한 등록 원문을 CLI의 설치 직전에도 대조한다. */
export function experimentRegistration(site: Checkout) {
	const name = site.ref.slice('refs/heads/'.length);
	if (!valid(name)) throw new Error('실험 이름을 확인하세요.');
	const raw = record(site, name);
	if (!raw) throw new Error('실험 소유 기록을 확인하세요.');
	return raw;
}

/** 버리기에서 이동 전에 고정한 원문과 대조한다. 다른 실험의 등록은 지우지 않는다. */
export function dropRegistration(live: Checkout, name: string, release?: string): string | null {
	if (!valid(name)) throw new Error('실험 이름을 확인할 수 없습니다.');
	const raw = record(live, name);
	if (release !== undefined) {
		if (!raw || raw !== release) throw new Error('실험의 소유 기록이 달라졌습니다.');
		unlinkSync(join(registry(live), name));
	}
	return raw;
}

/** 첫 조회와 실제 이동 직전에는 소유 기록을 현재 워크트리에서 다시 구성할 수 있어야 한다. */
export function confirmDropOwner(live: Checkout, site: Checkout, tree: Pick<ManagedExperiment, 'name' | 'owner'>, original = site.root): string {
	const raw = dropRegistration(live, tree.name);
	if (!raw || !registeredAs(raw, live, site, tree.owner, originOf(raw, live.format, tree.name), original)) {
		throw new Error('실험의 소유 기록이 달라졌습니다.');
	}
	return raw;
}

/** 주체가 한 바퀴 돌아와도 앞선 확인으로 다시 인계할 수 없다. */
export function ownerRevision(live: Checkout, name: string) {
	if (!valid(name)) throw new Error('실험 이름을 확인하세요.');
	const entry = lstatSync(join(registry(live), name), { bigint: true });
	return entry.ino + '/' + entry.ctimeNs;
}

/** 소유권 변경은 마지막으로 확인한 등록과 같을 때에만 한 번에 게시한다. */
function publish(live: Checkout, site: Checkout, name: string, expected: string | null, next: string): void {
	rememberLocation(live);
	rememberLocation(site);
	const path = join(registry(live), name);
	if (!publishFile(site, path, Buffer.from(next), 0o600, () => record(live, name) === expected)) {
		throw new Error('실험의 소유 기록이 달라졌습니다.');
	}
}

/** 첫 설치가 끊긴 실험과 허가가 해제된 실험은 등록이 같다. 만들기 기록이 남은 폴더만 첫 설치를 잇는다. */
function interrupted(live: Checkout, name: string, root: string): Creation | null {
	const made = readCreation(live, name);
	return made?.folder && made.folder === folderIdentity(root) ? made : null;
}

/** 준비를 마치기 전의 등록은 시작 커밋을 적는다. 폴더가 없으면 만들던 것이 무엇인지 이 기록으로만 안다. */
function unfinished(live: Checkout, name: string, root: string, raw: string): Creation | null {
	const fields: unknown = JSON.parse(raw);
	if (!fields || typeof fields !== 'object' || !('owner' in fields) || !('identity' in fields)) return null;
	const { live: at, source, root: folder, ref } = { live: null, source: null, root: null, ref: null, ...fields };
	const commit = ObjectName.parse(fields.owner, live.format);
	return commit && at === live.root && sameLocation(live, source) && folder === root && ref === 'refs/heads/' + name
		? { commit: commit.text, folder: String(fields.identity) } : null;
}

/** 어느 명령이 만들던 실험인지에 따라 다시 실행할 명령이 다르다. */
function again(name: string, kind?: Origin['kind']): string {
	if (kind === 'conflict') return 'hub sync를 다시 실행하세요.';
	return kind ? '처음 실행한 명령을 다시 실행하세요. 공유 실험은 hub try ' + name + ', 보관본은 인자 없는 hub restore가 보여 주는 명령입니다.'
		: 'hub try ' + name + '을 다시 실행하세요.';
}

/** 바깥 워크트리의 같은 폴더 이름과 중복 브랜치, 분리되거나 끊어진 등록도 이름을 차지한다. */
async function registrations(live: Checkout) {
	const listing = await gitText(live.root, ['worktree', 'list', '--porcelain', '-z']);
	checkAnchor(live);
	const records = listing.split('\0\0');
	if (records.pop() !== '') throw new Error('워크트리 목록이 잘렸습니다.');
	return records.map((block) => {
		const [top, ...lines] = block.split('\0');
		if (!top.startsWith('worktree ')) throw new Error('워크트리 경로가 없습니다.');
		const path = top.slice('worktree '.length);
		const branch = lines.find((line) => line.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length);
		return { path, branch, name: basename(path) };
	}).filter(({ path }) => path !== live.root);
}

export { registrations as experimentRegistrations };

/** 작업 공간 이름과 브랜치는 각각 유일해야 한다. */
async function unique(live: Checkout, root: string, name: string): Promise<void> {
	const matches = (await registrations(live)).filter((row) => row.name === name || row.branch === name);
	if (matches.length !== 1 || matches[0].path !== root || matches[0].branch !== name) {
		throw new Error('다른 작업 공간과 이름이나 브랜치가 겹칩니다.');
	}
}

/** 접두 경로가 겹치는 브랜치도 같은 이름의 새 브랜치를 막는다. */
async function occupiedNames(live: Checkout): Promise<Set<string>> {
	const names = new Set<string>();
	const refs = await gitText(live.root, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags']);
	for (const ref of refs.split('\n')) {
		if (ref.startsWith('refs/heads/')) names.add(ref.split('/')[2].toLowerCase());
		if (ref.startsWith('refs/tags/')) names.add(ref.slice('refs/tags/'.length).toLowerCase());
	}
	for (const row of await registrations(live)) {
		names.add(row.name.toLowerCase());
		if (row.branch) names.add(row.branch.toLowerCase());
	}
	return names;
}

/** 보관본을 준비하기 전에 기존 브랜치와 수동 사본도 확인한다. 같은 커밋을 받다 중단된 경우는 이어갈 수 있다. */
export async function restoreNameOccupied(live: Checkout, name: string, commit: string): Promise<boolean> {
	const root = join(live.root + '.workspaces', name);
	const raw = record(live, name);
	const pending = raw === null ? readCreation(live, name) : unfinished(live, name, root, raw);
	if (pending) return pending.commit !== commit;
	if (raw !== null || (directory(dirname(root)) && lstatSync(root, { throwIfNoEntry: false }))) return true;
	return (await occupiedNames(live)).has(name);
}

/** 먼저 같은 충돌이 있는지 전체 OID로 확인한다. 앞 번호가 다시 비어도 이미 작업 중인 실험을 잃지 않는다. */
async function conflictName(live: Checkout, commit: string): Promise<string> {
	const stem = conflictStem(commit);
	const known = directory(registry(live)) ? readdirSync(registry(live)) : [];
	const started = creationNames(live);
	let existing: string | undefined;
	for (const name of known) {
		if (!valid(name) || !forConflict(name, commit)) continue;
		const raw = record(live, name);
		const origin = raw && originOf(raw, live.format, name);
		if (!origin || origin.kind !== 'conflict' || origin.commit.text !== commit) continue;
		if (existing) throw new Error('같은 충돌의 등록이 여러 개입니다.');
		existing = name;
	}
	existing ??= started.find((name) => {
		const made = valid(name) && forConflict(name, commit) ? readCreation(live, name) : null;
		return made?.kind === 'conflict' && made.commit === commit;
	});
	if (existing) return existing;
	const occupied = await occupiedNames(live);
	const parent = live.root + '.workspaces';
	for (const name of [...known, ...started]) occupied.add(name.toLowerCase());
	if (directory(parent)) for (const name of readdirSync(parent)) occupied.add(name.toLowerCase());
	let name = stem;
	for (let i = 2; occupied.has(name); i++) name = stem + '-' + i;
	return name;
}

/** 새 실험은 main에서 분기하고 받은 실험은 커밋 그대로 연다. 남이 선점한 폴더와 브랜치는 재사용하지 않는다. */
async function create(live: Checkout, name: string, root: string, origin?: Origin, expected?: string): Promise<Checkout> {
	const head = await readHead(live);
	if (expected !== undefined && expected !== head.text) throw new Error('라이브 커밋이 바뀌었습니다.');
	directory(join(live.commonDir, 'worktrees'));
	directory(dirname(root));
	if (lstatSync(root, { throwIfNoEntry: false })) throw new Error('이미 사용 중인 폴더입니다.');
	if ((await occupiedNames(live)).has(name)) throw new Error('이미 사용 중인 이름입니다.');
	const commit = origin?.commit ?? await initialCommit(live, head);
	await recheckWriter(live);
	if ((await readHead(live)).text !== head.text) throw new Error('라이브 커밋이 바뀌었습니다.');
	directory(join(live.commonDir, 'worktrees'));
	confirmWriter(live);
	directory(registry(live), true);
	directory(dirname(root), true);
	const made = { commit: commit.text, kind: origin?.kind };
	recordCreation(live, name, made);
	// Git은 비어 있는 기존 폴더도 받아들이므로 직접 만든 빈 폴더만 넘긴다.
	mkdirSync(root, { mode: 0o700 });
	recordCreation(live, name, { ...made, folder: folderIdentity(root) ?? undefined });
	const reserved = lstatSync(root, { bigint: true });
	try {
		await gitText(live.root, [
			'-c', 'core.hooksPath=' + devNull, 'worktree', 'add', '--no-track', '-b', name, root, commit.text
		]);
	} catch (error) {
		// 비어 있고 여전히 같은 폴더일 때만 예약을 푼다. 일부라도 쓰인 트리와 브랜치는 보존한다.
		const left = lstatSync(root, { bigint: true, throwIfNoEntry: false });
		if (left?.dev === reserved.dev && left.ino === reserved.ino && realpathSync.native(root) === root &&
			!readdirSync(root).length) rmdirSync(root);
		throw error;
	}
	const site = await bindCheckout({ root, branch: name, commonDir: live.commonDir });
	await unique(live, root, name);
	const now = lstatSync(root, { bigint: true });
	if (reserved.dev !== now.dev || reserved.ino !== now.ino || (await readHead(site)).text !== commit.text) {
		throw new Error('만든 작업 사본이 바뀌었습니다.');
	}
	confirmWriter(live);
	publish(live, site, name, null, encoded(live, site, commit.text, origin));
	return site;
}

/** 파일이 HEAD와 같아도 스테이징한 다른 내용이나 미완 쓰기를 넘기지 않는다. */
async function clean(site: Checkout): Promise<boolean> {
	if (pendingRestore(site) || lstatSync(join(site.gitDir, 'hub-write.json'), { throwIfNoEntry: false })) return false;
	const head = await readHead(site);
	const tree = await treeOf(site, head);
	const index = await readIndex(site);
	if (!index || difference(index, tree).length) return false;
	return (await compareDisk(site, tree))?.different.length === 0 && (await readHead(site)).text === head.text;
}

/** 이름이 없는 직접 생성 브랜치라도, 관리 작업 사본에서 바꿔 단 이름이면 반영을 막는다. */
async function unmanaged(live: Checkout, branch: string): Promise<WriterReadOnly | null> {
	for (const row of await registrations(live)) {
		if (row.branch !== branch) continue;
		const made = valid(row.name) && interrupted(live, row.name, row.path);
		if (made) return { message: `만들다 멈춘 실험입니다. ${again(row.name, made.kind)}` };
		if (valid(row.name) && record(live, row.name) !== null) return {
			message: `허브가 만든 폴더 ${folderName(row.path)}의 브랜치가 바뀌었습니다. 그 폴더에서 git switch ${row.name}으로 되돌리세요.`
		};
		const site = await bindCheckout({ root: row.path, branch, commonDir: live.commonDir });
		if (lstatSync(join(site.gitDir, 'presentation-hub-writer'), { throwIfNoEntry: false })) {
			return { message: `허브가 만든 폴더 ${folderName(row.path)}의 실험 등록이 없어 쓰지 않습니다. ` +
				'다른 이름으로 hub try를 실행하고 필요한 파일을 그 폴더로 복사하세요.' };
		}
	}
	return null;
}

/** 서버 재시작 뒤에도 매번 디스크와 Git의 양방향 등록을 확인한다. 입력 경로 또는 메모리 목록을 권한으로 쓰지 않는다. */
export function createExperimentOwner(hubRoot: string, ports: ExperimentOwnerPorts): ExperimentOwner {
	/** 인수를 명시하지 않으면 확인만 한다. 준비 중에는 같은 이름의 명시 요청만 준비를 이어간다. */
	async function access(
		target: WriterCheckout, name: string, take?: ManagedExperiment['owner'], request?: Origin, approved?: Approval
	): Promise<Lookup> {
		let problem = '내용 폴더의 Git 연결이나 쓰기 허가를 확인할 수 없습니다. 허브 서버를 다시 시작한 뒤 같은 명령을 실행하세요.';
		try {
			if (take !== undefined && (take !== 'files' && take !== 'hub')) return { message: '쓰기 주체가 올바르지 않습니다.' };
			if (take && !valid(name)) return { message: '실험 이름은 main을 제외한 소문자와 숫자를 하이픈으로 이어 64자 이내로 적으세요.' };
			if (target.branch !== 'main') return { message: problem };
			const live = await bindWriter(target);
			if (!regularFile(join(live.gitDir, 'presentation-hub-writer'))) return { message: problem };
			if (!valid(name)) return await unmanaged(live, name);
			const root = join(live.root + '.workspaces', name);
			const folder = folderName(root);
			problem = `실험의 소유 기록이나 Git 등록이 달라졌습니다. 폴더 ${folder}가 원래 자리에 있고 브랜치가 ${name}인지 확인하세요.`;
			let raw = record(live, name);
			// 새 실험은 기존 실험을 인수하지 않고, 인계는 사라진 실험을 새로 만들지 않는다.
			if (approved && ((await readHead(live)).text !== approved.live ||
				(approved.previous && raw !== approved.previous.registration))) return { message: problem };
			const registered = raw === null ? undefined : originOf(raw, live.format, name);
			const pending = raw === null ? readCreation(live, name) : unfinished(live, name, root, raw);
			const kind = registered?.kind ?? pending?.kind;
			const present = !!lstatSync(root, { throwIfNoEntry: false });
			// 폴더를 옮겨 비운 자리에서만 준비 중이던 등록을 물린다. 준비를 마친 실험의 등록은 폴더가 없어도 지우지 않는다.
			if (take && !approved?.previous && pending && (raw === null || !present)) {
				if (kind && !request && present) {
					return { message: `만들다 멈춘 실험입니다. ${again(name, kind)} ` +
						`이 이름으로 새로 시작하려면 폴더 ${folder}를 다른 곳으로 옮긴 뒤 hub try ${name}을 실행하세요.` };
				}
				const blocked = await discardCreation(live, name, root, pending, await registrations(live));
				if (blocked) return { message: `${blocked} ${again(name, request?.kind)}` };
				if (raw !== null) dropRegistration(live, name, raw);
				clearCreation(live, name);
				raw = null;
			}
			const origin = raw === null ? request : registered;
			const move = `폴더 ${folder}를 다른 곳으로 옮긴 뒤 ${again(name, request?.kind ?? kind)}`;
			if (request && (origin?.kind !== request.kind || origin.commit.text !== request.commit.text)) {
				return { message: pending ? `다른 커밋에서 준비하다 멈춘 실험입니다. ${move}` : `이름이 ${name}인 실험이 이미 열려 있습니다. hub try ${name}으로 이어받으세요.` };
			}
			let site: Checkout;
			if (raw === null) {
				if (!take) return await unmanaged(live, name);
				problem = `실험을 만들 수 없습니다. 브랜치 ${name}이나 폴더 ${folder}가 이미 있으면 ` +
					(request ? '옮기거나 이름을 바꾸고' : '다른 이름을 쓰고') +
					', 없으면 내용 폴더의 tsconfig.json과 .gitignore를 확인한 뒤 ' + again(name, request?.kind);
				site = await create(live, name, root, origin, approved?.live);
				raw = record(live, name);
			} else {
				if (!directory(dirname(root))) return { message: problem };
				await unique(live, root, name);
				site = await bindCheckout({ root, branch: name, commonDir: live.commonDir });
			}
			let version = ownerRevision(live, name);
			const head = await readHead(site);
			const owner = registeredAs(raw, live, site, 'files', origin) ? 'files' : registeredAs(raw, live, site, 'hub', origin) ? 'hub' : null;
			if (approved && (approved.previous ? !owner || head.text !== approved.previous.commit : !!owner)) {
				return { message: '실험 이름을 이미 사용 중이거나 확인한 작업 사본이 바뀌었습니다.' };
			}
			if (!owner && !registeredAs(raw, live, site, head.text, origin)) return { message: problem };
			// 준비를 재개할 때도 사본의 설정 커밋은 확인한 라이브에서 출발해야 한다.
			if (approved && !owner && head.text !== approved.live && !await advances(site, await readHead(live), head)) {
				return { message: problem };
			}
			if (!owner && origin && (!request || head.text !== origin.commit.text)) {
				return { message: `준비 중인 실험입니다. ${again(name, origin.kind)}` };
			}
			if (!owner && !take) return { message: `준비 중인 실험입니다. ${again(name)}` };
			if (owner && origin && origin.commit.text !== head.text && !await advances(site, origin.commit, head)) {
				return { message: problem };
			}
			if (owner && request) {
				if (request.kind === 'shared') return { message: `이름이 ${name}인 실험이 이미 열려 있습니다. hub try ${name}으로 이어받으세요.` };
				// 같은 충돌을 다시 받은 경우 파일 작업자에게 넘긴 상태와 미저장 변경도 그대로 둔다.
				take = undefined;
			}
			if (owner) {
				if (!regularFile(join(site.gitDir, 'presentation-hub-writer'))) return { message: problem };
				editorLinks(site, hubRoot, false);
			}
			/** 포트 호출 사이에 다른 경로로 바뀌었다면 훅 설치나 다음 파일 쓰기를 시작하지 않는다. */
			const confirm = () => {
				confirmWriter(live);
				checkAnchor(site);
				if (record(live, name) !== raw || ownerRevision(live, name) !== version) throw new Error('소유 기록이 바뀌었습니다.');
			};
			/** 방금 만들었거나 첫 설치가 끊긴 실험에만 표시를 설치한다. 그 밖의 준비 재시도와 인계는 기존 허가를 검사만 한다. */
			const authorize = async (mode: 'mark' | 'inspect') => {
				confirm();
				const writer = await prepareWriter({ hubRoot, contentRoot: live.root, experiment: { root, branch: name } }, {
					readCheckout: async (path) => {
						const result = await ports.readCheckout(path);
						confirm();
						return result;
					}
				}, mode === 'mark' ? { confirmExperiment: confirm } : 'inspect');
				confirm();
				if ('message' in writer) return writer;
				if (writer.gitDir !== site.gitDir || writer.commonDir !== live.commonDir) return { message: problem };
				return writer;
			};
			const first = !owner && interrupted(live, name, root)?.commit === head.text;
			if (!owner && !first && !regularFile(join(site.gitDir, 'presentation-hub-writer'))) {
				return { message: `첫 준비를 마치기 전에 쓰기 허가가 사라져 이 실험을 이어 열 수 없습니다. ${move}` };
			}
			if (first) {
				// 표시를 게시하다 끊기면 임시 이름의 하드 링크가 남아 온전한 표시로 인정되지 않는다. 표시와 같은 파일일 때만 뗀다.
				const inspect = (file: string) => lstatSync(join(site.gitDir, file), { bigint: true, throwIfNoEntry: false });
				const marker = inspect('presentation-hub-writer');
				for (const file of marker ? readdirSync(site.gitDir) : []) {
					if (!/^\.presentation-hub-[0-9a-f-]{36}$/.test(file)) continue;
					const found = inspect(file);
					if (found?.dev === marker?.dev && found?.ino === marker?.ino) unlinkSync(join(site.gitDir, file));
				}
			}
			let tree: WriterCheckout | WriterReadOnly;
			try {
				tree = await authorize(first ? 'mark' : 'inspect');
			} finally {
				// 거절된 설치를 나중에 되풀이하지 않는다. 기록은 이 설치 도중 강제 종료된 때만 남는다.
				if (first) clearCreation(live, name);
			}
			if ('message' in tree) return tree;
			const permitted = await bindWriter(tree);
			if (take) {
				const resolving = owner && await ports.resolving(tree);
				if (!owner) {
					problem = `준비 중인 작업 사본의 파일이 달라졌거나 확인할 수 없습니다. ${move}`;
					if (!await clean(site)) return { message: problem };
					const preflight = () => {
						confirm();
						confirmWriter(permitted);
						editorLinks(site, hubRoot, false);
					};
					if (origin) await excludeLocalOutputs(site, preflight);
					else preflight();
					// 받은 커밋은 편집 도중의 원문일 수 있다. 설치되지 않아도 열어야 그 사본에서 고칠 수 있다.
					if (!await ports.prepare(root) && !origin) {
						return { message: `의존성을 설치하지 못했습니다. 네트워크와 내용 폴더의 package.json을 확인하고 ${again(name)} ` +
							`package.json을 고쳐 반영했다면 먼저 폴더 ${folder}를 다른 곳으로 옮기세요.` };
					}
				}
				await unique(live, root, name);
				await recheckWriter(permitted);
				if (!owner) {
					if ((await readHead(site)).text !== head.text || !await clean(site)) return { message: problem };
					confirm();
					confirmWriter(permitted);
					editorLinks(site, hubRoot, true);
				}
				if (owner) {
					problem = `폴더 ${folder}에 저장하지 않은 변경이 있어 이어받을 수 없습니다. ` + (owner === 'files'
						? '그 폴더에서 hub save로 저장한 뒤 다시 실행하세요.'
						: `바꾼 파일을 되돌리거나 hub drop ${name} --preview로 변경까지 보관한 뒤 hub restore로 되살리세요.`);
				}
				if (!resolving && !await clean(site)) return { message: problem };
			}
			await unique(live, root, name);
			if ((await readHead(site)).text !== head.text) return { message: '확인하는 동안 실험 커밋이 달라졌습니다. 같은 명령을 다시 실행하세요.' };
			confirm();
			confirmWriter(permitted);
			editorLinks(site, hubRoot, false);
			if (approved && ((await readHead(live)).text !== approved.live ||
				(approved.previous && ownerRevision(live, name) !== approved.previous.revision))) return { message: problem };
			const next = take ?? owner;
			if (!next) return { message: problem };
			if (take && take !== owner) {
				const updated = encoded(live, site, take, origin);
				publish(live, site, name, raw, updated);
				raw = updated;
				version = ownerRevision(live, name);
				confirm();
				tree = await authorize('inspect');
				if ('message' in tree) return tree;
			}
			// 허가 문맥은 원본 객체에만 연결된다. 경로를 복사해 새 핸들을 만들지 않는다.
			const result = Object.assign(tree, { name, owner: next });
			ownership.set(result, () => {
				if (result.name !== name || result.owner !== next) throw new Error('편집 주체가 바뀌었습니다.');
				confirm();
			});
			return result;
		} catch {
			return { message: problem };
		}
	}

	/** 원격을 조회하는 쪽이 확인한 커밋만 받는다. 실패할 때 Git 오류나 기기의 절대 경로를 노출하지 않는다. */
	async function receive(
		target: WriterCheckout, raw: string, request: { kind: 'shared'; name: string } | { kind: 'conflict' }
	): Promise<ManagedExperiment> {
		try {
			if (target.branch !== 'main' || (request.kind === 'shared' && !valid(request.name))) throw new Error();
			const live = await bindCheckout(target);
			const commit = await receivedCommit(live, raw);
			const desired = request.kind === 'shared' ? request.name : await conflictName(live, commit.text);
			checkAnchor(live);
			const tree = await access(target, desired, 'hub', { kind: request.kind, commit });
			if (!tree || 'message' in tree) {
				throw new Error('실험을 열 수 없습니다. ' + (tree?.message ?? ''), { cause: refused });
			}
			return tree;
		} catch (error) {
			if (experimentRefusal(error)) throw error;
			throw new Error('실험을 열 수 없습니다. 이름이 올바른지, 받은 커밋에 심볼릭 링크나 서브모듈이 없는지 확인하세요.', { cause: error });
		}
	}

	/** 브랜치와 주소의 이름은 항상 같다. 경로를 조합하기 전에 검사한다. */
	const lookup = (live: WriterCheckout, name: string) => writeInTurn(() => access(live, name));

	return {
		createShared: (live, name, commit) => writeInTurn(() => receive(live, commit, { kind: 'shared', name })),
		createConflict: (live, commit) => writeInTurn(() => receive(live, commit, { kind: 'conflict' })),
		take: (live, name, owner = 'files', approved) => writeInTurn(async () =>
			await access(live, name, owner, undefined, approved) ?? { message: '실험을 이어받을 수 없습니다.' }),
		byName: (live, name) => writeInTurn(() => access(live, name)),
		byBranch: lookup,
		list: (target) => writeInTurn(async () => {
			const live = await bindCheckout(target);
			if (target.branch !== 'main' || !directory(registry(live))) return [];
			const result: ManagedExperiment[] = [];
			for (const name of readdirSync(registry(live)).filter(valid).sort()) {
				const found = await access(target, name);
				if (found && !('message' in found)) result.push(found);
			}
			return result;
		})
	};
}
