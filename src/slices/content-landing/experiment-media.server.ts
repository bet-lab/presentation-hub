/** 같은 기기의 CLI가 파일을 놓고, 허브는 한 쓰기 큐에서 그 내용을 고정해 커밋한다. */
import { randomBytes } from 'node:crypto';
import { gitBytes } from '../../platform/git.server.ts';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import { commandRepositoryId, type CommandCheckout } from './command-checkout.server.ts';
import { MEDIA_TITLE } from './deck-history.wire.ts';
import {
	checkDestinations, checkMediaRecord, collectionPending, expectRecord, mediaFileAtBase, mediaPending, pendingAt, placeMediaFiles,
	releaseStaging, setRecord
} from './experiment-media-files.server.ts';
import { readMediaPlan, type MediaRecord, type PreparedMedia } from './experiment-media.wire.ts';
import { bindExperiment, type ManagedExperiment } from './experiment-owner.server.ts';
import { saveExperiment } from './experiment-save.server.ts';
import { matchingVisualText } from './media-meta.server.ts';
import { blob, blobName, treeOf, type Tree } from './objects.server.ts';
import { stillCurrent } from './recovery.server.ts';
import { compareDisk } from './worktree.server.ts';
import { NoRecord } from './write.model.ts';
import type { FileChange } from './write.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

export { mediaPending, type PreparedMedia };

export type MediaCommand = Pick<CommandCheckout, 'branch' | 'checkout'> & { token: string } & (
	| { action: 'media-begin' | 'media-finish' | 'media-cancel' }
	| { action: 'media-plan'; plan: string }
);
export type MediaReply = { state: 'media-ready' } | { state: 'media-saved'; commit: string };

export type MediaClientPorts = {
	prepare(root: string, files: readonly string[], report: (line: string) => void): Promise<PreparedMedia>;
	request(command: MediaCommand): Promise<MediaReply>;
	report(line: string): void;
};

export type ExperimentMediaPorts = {
	byName(live: WriterCheckout, name: string): Promise<ManagedExperiment | { message: string } | null>;
	recover(tree: ManagedExperiment): Promise<{ active: boolean; problem: unknown } | null>;
	pause(tree: ManagedExperiment): Promise<void>;
	track(tree: ManagedExperiment): Promise<void>;
	verifyMediaAdd(root: string, plan: PreparedMedia): Promise<void>;
};

const refused = () => new Error('파일 편집용 작업 사본과 실험의 커밋을 확인하세요.');
const interrupted = () => new Error('넣던 매체의 저장을 확인하지 못했습니다. 같은 파일로 hub media add를 다시 실행하세요.');

/** 실제 응답과 이 워크트리의 기록을 모두 확인한다. 다른 서버에서 돌아온 ready만으로는 쓰지 않는다. */
export async function addExperimentMedia(here: CommandCheckout, files: readonly string[], ports: MediaClientPorts) {
	if (!files.length || here.branch === 'main' || here.gitDir === here.commonDir) throw refused();
	const site = await bindCheckout(here);
	const { branch, checkout } = here;
	const token = randomBytes(16).toString('hex');
	const base = { branch, checkout, token };
	const current = async () => {
		if ((await readHead(site)).text !== checkout.commit) throw refused();
		const record = pendingAt(site);
		if (!record || record.base !== checkout.commit) throw interrupted();
		return record;
	};
	let sealed = false;
	try {
		if ((await ports.request({ ...base, action: 'media-begin' })).state !== 'media-ready') throw interrupted();
		const started = await current();
		if (!started.plan && started.token !== token) throw interrupted();
		const raw = JSON.stringify(await ports.prepare(here.root, files, ports.report));
		const plan = readMediaPlan(raw);
		if (!plan) throw new Error('매체 이름이나 파일 목록을 확인하세요.');
		const before = await current();
		if (before.plan) {
			if (JSON.stringify(before.plan) !== raw) throw interrupted();
			releaseStaging(site, before, plan);
		}
		const head = await readHead(site);
		if (head.text !== checkout.commit) throw refused();
		const tree = await treeOf(site, head);
		checkDestinations(site, tree, plan);
		if ((await ports.request({ ...base, action: 'media-plan', plan: raw })).state !== 'media-ready') throw interrupted();
		sealed = true;
		const record = await current();
		if (record.token !== token || JSON.stringify(record.plan) !== raw) throw interrupted();
		placeMediaFiles(site, tree, record);
		const result = await ports.request({ ...base, action: 'media-finish' });
		if (result.state !== 'media-saved' || (await readHead(site)).text !== result.commit) throw interrupted();
		return { added: plan.added, commit: result.commit };
	} catch (error) {
		// plan 응답을 잃었어도 서버는 이미 확정한 목록의 취소를 거절한다.
		if (!sealed) await ports.request({ ...base, action: 'media-cancel' }).catch(() => {});
		throw error;
	}
}

/** 무시 규칙으로 빠진 파일, 다른 매체 변경, 검증 뒤의 재편집도 실제 저장 스냅숏에서 확인한다. */
function subject(site: Checkout, plan: PreparedMedia, before: Tree, changes: readonly FileChange[]): string {
	const files = plan.files.map((file) => mediaFileAtBase(site, before, file));
	const wanted = new Map(files.map(({ path, text }) => [path, blobName(site, Buffer.from(text))]));
	for (const { path, mode, bytes } of changes) {
		if (!path.startsWith('media/')) continue;
		if (before.has(path) || !bytes || mode !== '100644' || wanted.get(path) !== blobName(site, bytes)) throw interrupted();
		wanted.delete(path);
	}
	for (const [path, oid] of wanted) {
		const entry = before.get(path);
		if (!entry || entry.mode !== '100644' || entry.oid !== oid) throw interrupted();
	}
	return MEDIA_TITLE + '\n\n' + plan.added.map((item) => item.name).join('\n');
}

/** 기록을 확정하기 전에 기존 파일의 편집·삭제와 Git에 들어가지 않을 새 경로를 가려낸다. */
async function preflight(site: Checkout, base: string, plan: PreparedMedia) {
	const head = await readHead(site);
	if (head.text !== base) throw refused();
	const before = await treeOf(site, head);
	checkDestinations(site, before, plan);
	const disk = await compareDisk(site, before);
	const paths = new Set(plan.files.map(({ path }) => path));
	if (!disk || disk.different.length !== disk.changes.length || disk.changes.some(({ path }) =>
		path.startsWith('media/') && (before.has(path) || !paths.has(path)))) throw interrupted();
	const added = [...paths].filter((path) => !before.has(path));
	await checkTracked(site, added);
	if (!await stillCurrent(site, head, new NoRecord())) throw refused();
}

export async function checkTracked(site: Checkout, added: string[]) {
	if (added.length) {
		// check-ignore는 literal pathspec을 받지 않는다. 여기에는 검증한 해시와 이름으로 된 경로만 온다.
		try {
			await gitBytes(site.root, ['--no-literal-pathspecs', 'check-ignore', '-z', '--stdin'],
				{ input: added.join('\0') + '\0' });
			throw new Error('Git이 무시하는 매체 파일이 있습니다.');
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
		}
	}
}

/** 같은 사본에서 작업을 이어받는다. 파일을 놓기 시작한 뒤에는 같은 목록만 다시 허가한다. */
async function begin(site: Checkout, previous: MediaRecord | null, token: string, base: string) {
	const head = await readHead(site);
	if (head.text !== base || !await stillCurrent(site, head, new NoRecord())) throw refused();
	if (previous?.next === base) {
		// 브랜치를 옮긴 뒤 기록을 지우기 전에 끝났다. 다른 커밋을 완료로 추측하지 않는다.
		if (!previous.plan) throw interrupted();
		// 커밋 뒤에 편집했을 수 있는 작업 사본은 새 요청의 사전 검사에서 별도로 대조한다.
		const tree = await treeOf(site, head);
		for (const item of previous.plan.files) {
			const entry = tree.get(item.path);
			if (entry?.mode !== '100644') throw interrupted();
			if (entry.oid !== blobName(site, Buffer.from(item.text)) &&
				matchingVisualText(item, await blob(site, entry)) === null) throw interrupted();
		}
	} else if (previous) {
		if (previous.base !== base) throw interrupted();
		if (previous.plan) return checkMediaRecord(site, base, previous);
	}
	await setRecord(site, base, previous, { identity: site.identity, ref: site.ref, token, base, plan: null, next: null });
}

/** 이 함수는 기존 라이브 쓰기 큐 안에서만 실행한다. 서버는 사용자가 보낸 경로를 파일로 열지 않는다. */
export async function runExperimentMedia(
	live: WriterCheckout, command: MediaCommand, ports: ExperimentMediaPorts
): Promise<MediaReply> {
	const { branch, checkout, token } = command;
	if (!/^[a-f0-9]{32}$/.test(token) || branch === 'main' ||
		commandRepositoryId(live.commonDir) !== checkout.repository) throw refused();
	const tree = await ports.byName(live, branch);
	if (!tree || 'message' in tree || tree.name !== branch || tree.branch !== branch || tree.owner !== 'files' ||
		tree.commonDir !== live.commonDir || tree.gitDir === tree.commonDir) throw refused();
	if (collectionPending(tree)) throw interrupted();
	const site = await bindExperiment(tree);
	if ((await readHead(site)).text !== checkout.commit) throw refused();
	const conflict = await ports.recover(tree);
	if (conflict?.active || conflict?.problem) throw refused();
	const previous = pendingAt(site);
	const ready: MediaReply = { state: 'media-ready' };
	try {
		if (command.action === 'media-begin') {
			await ports.pause(tree);
			await writeInTurn(() => begin(site, previous, token, checkout.commit));
			return ready;
		}
		if (!previous || previous.base !== checkout.commit) throw interrupted();
		if (command.action === 'media-plan') {
			if (previous.plan ? JSON.stringify(previous.plan) !== command.plan : previous.token !== token) throw interrupted();
			const plan = readMediaPlan(command.plan);
			if (!plan) throw interrupted();
			await ports.verifyMediaAdd(tree.root, plan);
			await writeInTurn(async () => {
				await preflight(site, checkout.commit, plan);
				await setRecord(site, checkout.commit, previous, { ...previous, token, plan, next: null });
			});
			return ready;
		}
		if (previous.token !== token) throw interrupted();
		if (command.action === 'media-cancel' && !previous.plan) {
			await writeInTurn(() => setRecord(site, checkout.commit, previous, null));
			return ready;
		}
		const plan = previous.plan;
		if (command.action !== 'media-finish' || !plan) throw interrupted();
		await ports.verifyMediaAdd(tree.root, plan);
		let record = previous;
		const saved = await saveExperiment(tree, checkout.commit, async (step, next) => {
			if (step !== 'candidate' || !next) return;
			const advancing = { ...record, next };
			await setRecord(site, checkout.commit, record, advancing);
			record = advancing;
		}, (before, changes) => {
			expectRecord(site, record);
			return subject(site, plan, before, changes);
		});
		if (saved.problem) throw interrupted();
		await writeInTurn(() => setRecord(site, saved.head, record, null));
		return { state: 'media-saved', commit: saved.head };
	} finally {
		// 시작·취소 실패 때도 반쯤 적용한 작업의 감시를 다시 켜지 않는다.
		if (!mediaPending(tree)) {
			const current = await ports.byName(live, branch);
			if (current && !('message' in current)) await ports.track(current);
		}
	}
}
