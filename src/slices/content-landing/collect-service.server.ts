/** 여러 파일을 놓는 동안에는 같은 실험의 저장·인계·보관과 빌드를 막는다. 커밋은 허브만 만든다. */
import { isDeepStrictEqual } from 'node:util';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { catchupActive } from './catchup.server.ts';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import {
	checkInstalled, clearCollection, collectionAtBase, destinations, expectCollection, inspectStaging, pendingCollection,
	proposal, registrationId, setCollection, snapshotId
} from './collect-files.server.ts';
import { collectedItems, readCollectCommand, type CollectCommand, type CollectRecord, type CollectReply } from './collect.wire.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import { readCatalogFiles, readTransferFiles } from './committed-files.server.ts';
import { dropPending } from './drop.server.ts';
import { pendingAt } from './experiment-media-files.server.ts';
import { checkTracked, mediaPending } from './experiment-media.server.ts';
import type { CollectPlan, PreparedMedia } from './experiment-media.wire.ts';
import { localCommand, reject } from './experiment-request.server.ts';
import { saveExperiment } from './experiment-save.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import { blobName, difference, readIndex, treeOf, type Tree } from './objects.server.ts';
import type { LibraryPorts, SourceIssue } from './ports.ts';
import { stillCurrent } from './recovery.server.ts';
import { compareDisk } from './worktree.server.ts';
import { NoRecord } from './write.model.ts';
import { ObjectName } from './write.values.ts';
import type { FileChange } from './write.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { responseHeaders } from './write-request.server.ts';

type Experiments = ReturnType<typeof createExperimentService>;
export type VerifyReferenceMedia = (root: string, plan: PreparedMedia) => Promise<void>;

const changed = () => new Error('수집할 작업 사본이나 파일이 다릅니다.');
const reply = (result: CollectReply) => Response.json(result, { headers: responseHeaders() });
export const collectRequest = (request: Request, origin?: string) => localCommand(request, origin, readCollectCommand, 8192);

/** 승인 이후에는 같은 계획만 다시 허용한다. 작업 사본이 바뀌었으면 복구를 추정하지 않는다. */
async function clean(site: Checkout, base: string) {
	const head = await readHead(site);
	if (head.text !== base) throw changed();
	const before = await treeOf(site, head);
	const index = await readIndex(site);
	const disk = await compareDisk(site, before);
	if (!index || difference(index, before).length || !disk || disk.different.length ||
		!await stillCurrent(site, head, new NoRecord())) throw changed();
	return before;
}

function invalidReference({ file, path, rule }: SourceIssue) {
	return reject('collection', '참조를 확인해 주세요. [' + rule + '] ' + file + (path ? '#' + path : ''), 422);
}

async function validate(
	site: Checkout, base: string, plan: CollectPlan, library: LibraryPorts, verify: VerifyReferenceMedia
) {
	const { library: original, themes } = await readCatalogFiles(site, base);
	const files = new Map(original.map(({ path, bytes }) => [path, { path, bytes }]));
	for (const { path, text } of plan.files) files.set(path, { path, bytes: Buffer.from(text) });
	const before = library.read(original);
	const after = library.read([...files.values()]);
	// 재측정·가져오기로 조각이 달라져 기존 테마의 출처가 끊어지면 수집도 확정하지 않는다.
	if (!before.ok) return invalidReference(before.issues[0]);
	if (!after.ok) return invalidReference(after.issues[0]);
	const [broken] = library.themes.introduced([...original, ...themes], [...files.values(), ...themes]);
	if (broken) return invalidReference(broken);
	const prior = collectedItems(before.value.items);
	const items = collectedItems(after.value.items);
	const media = new Set(plan.media?.added.map(({ ref }) => ref));
	const used = new Set<string>();
	const folders = new Set<string>();
	for (const { path } of plan.files) {
		if (!path.startsWith('library/items/')) continue;
		const old = prior.get(path);
		const item = items.get(path);
		if (!item || (old && (old.favorite !== item.favorite || !isDeepStrictEqual(old.marks, item.marks) ||
			old.from !== item.from || old.detail?.pdf !== item.detail?.pdf || old.detail?.folder !== item.detail?.folder ||
			(old.id.startsWith('deck-') && old.notes !== item.notes)))) throw changed();
		const pages = old?.detail?.pages;
		if (pages && !isDeepStrictEqual(pages, item.detail?.pages)) throw changed();
		if (item.detail?.folder) folders.add(item.detail.folder);
		for (const ref of item.media) {
			if (!media.has(ref) && !old?.media.includes(ref)) throw changed();
			used.add(ref);
		}
	}
	for (const { path } of plan.files) {
		if (path.startsWith('library/taste/') && !folders.has(path.slice(0, path.lastIndexOf('/')))) throw changed();
	}
	if ([...media].some((ref) => !used.has(ref))) throw changed();
	const changedFiles = new Set(plan.files.map(({ path }) => path));
	const uses = after.mediaUses.filter(({ file }) => changedFiles.has(file));
	if (plan.media) {
		await verify(site.root, plan.media);
		library.verifyMediaUses(
			uses.filter(({ sha256 }) => media.has('media:' + sha256)),
			plan.media.added.map(({ ref, type }) => ({ sha256: ref.slice('media:'.length), type }))
		);
	}
	// 재측정에서 새로 준비하지 않은 기존 첨부물도 원래 커밋의 메타와 기기 바이트로 확인한다.
	const retained = [...used].filter((ref) => !media.has(ref)).map((ref) => ref.slice('media:'.length));
	if (retained.length) {
		const source = await readTransferFiles(site, base, 'library');
		await library.verifyMedia(site.root, site.commonDir, source.media, retained,
			uses.filter(({ sha256 }) => !media.has('media:' + sha256)));
	}
}

/** 자동 저장과 달리 수집 직전이나 도중에 별도로 고친 파일은 함께 커밋하지 않는다. */
function subject(site: Checkout, before: Tree, plan: CollectPlan, changes: readonly FileChange[]) {
	const files = collectionAtBase(site, before, plan);
	const wanted = new Map(files.map(({ path, text }) => [path, blobName(site, Buffer.from(text))]));
	for (const { path, bytes, mode } of changes) {
		if (!bytes || mode !== '100644' || wanted.get(path) !== blobName(site, bytes)) throw changed();
		wanted.delete(path);
	}
	for (const [path, oid] of wanted) if (before.get(path)?.oid !== oid) throw changed();
	return '참고 라이브러리 수집' + (plan.media ? '\n\n' + plan.media.added.map(({ name }) => name).join('\n') : '');
}

export async function collectInTurn(
	live: WriterCheckout, command: CollectCommand, experiments: Experiments, library: LibraryPorts, verify: VerifyReferenceMedia
) {
	const { branch, checkout, token, action } = command;
	const refused = () => reject('collection', '작업 사본의 편집 권한과 커밋, 미저장 변경, 수집 계획과 중단 기록을 확인하세요.');
	if (checkout.repository !== commandRepositoryId(live.commonDir) || dropPending(live, branch)) return refused();
	const tree = await experiments.byName(live, branch);
	if (!tree || 'message' in tree || tree.name !== branch || tree.branch !== branch || tree.owner !== 'files' ||
		tree.commonDir !== live.commonDir || tree.gitDir === tree.commonDir || catchupActive(tree)) return refused();
	const site = await bindCheckout(tree);
	const head = await readHead(site);
	if (head.text !== checkout.commit || pendingAt(site) || !await stillCurrent(site, head, new NoRecord())) return refused();
	const previous = pendingCollection(site);
	if (action === 'snapshot') {
		if (previous) return refused();
		const before = await clean(site, head.text).catch(() => null);
		if (!before) return refused();
		return reply({ state: 'snapshot', snapshot: snapshotId(site, before) });
	}
	if (action === 'seal' ? previous : !previous || previous.token !== token) return refused();
	try {
		await experiments.pause(tree);
		if (command.action === 'seal') {
			const plan = proposal(site, command);
			const problem = await validate(site, head.text, plan, library, verify);
			if (problem) return problem;
			const before = await clean(site, head.text);
			await checkTracked(site, destinations(plan).map(({ path }) => path).filter((path) => !before.has(path)));
			await writeInTurn(async () => {
				if (!await stillCurrent(site, head, new NoRecord()) || snapshotId(site, before) !== command.snapshot) throw changed();
				const entries = inspectStaging(site, token, plan, before);
				setCollection(site, null, {
					identity: site.identity, ref: site.ref, registration: registrationId(site), token,
					base: head.text, digest: command.digest, next: null, rollback: false, entries
				});
			});
			return reply({ state: 'ready' });
		}
		if (!previous || (previous.base !== head.text && previous.next !== head.text)) return refused();
		const plan = proposal(site, previous);
		const base = ObjectName.parse(previous.base, site.format);
		if (!base) return refused();
		const before = await treeOf(site, base);
		if (action === 'rollback') {
			if (head.text !== previous.base) return refused();
			await writeInTurn(async () => setCollection(site, previous, { ...previous, next: null, rollback: true }));
			return reply({ state: 'rollback' });
		}
		if (previous.rollback) {
			if (action === 'resume') return reply({ state: 'rollback' });
			if (action !== 'cancel') return refused();
			await clean(site, previous.base);
			await writeInTurn(async () => clearCollection(site, previous, plan, before));
			return reply({ state: 'ready' });
		}
		if (action !== 'resume' && action !== 'finish') return refused();
		const problem = await validate(site, previous.base, plan, library, verify);
		if (problem) return problem;
		if (action === 'resume' && head.text === previous.base) return reply({ state: 'ready' });
		// ref 이동 뒤 종료된 경우에는 앞 인덱스만 맞춘다. 작업 사본의 새 편집을 두 번째 커밋에 담지 않는다.
		let record: CollectRecord = previous;
		const confirm = () => {
			expectCollection(site, record);
			checkInstalled(site, record, plan, before);
		};
		confirm();
		const saved = await saveExperiment(tree, head.text, async (step, next) => {
			if (step !== 'candidate' || !next) return;
			confirm();
			const advancing = { ...record, next };
			setCollection(site, record, advancing);
			record = advancing;
		}, (current, changes) => {
			confirm();
			if (head.text !== previous.base && changes.length) throw changed();
			return subject(site, current, plan, changes);
		});
		if (saved.problem) throw changed();
		await writeInTurn(async () => clearCollection(site, record, plan, before));
		library.workspaceChanged(branch);
		return reply({ state: 'saved', commit: saved.head });
	} catch (error) {
		if (action === 'finish' || action === 'resume' || action === 'cancel') throw error;
		return refused();
	} finally {
		if (!mediaPending(tree)) await experiments.track(tree);
	}
}
