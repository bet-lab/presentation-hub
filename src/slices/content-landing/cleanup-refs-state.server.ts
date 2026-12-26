/** 정리는 참조나 작업 사본을 하나라도 확인할 수 없으면 그 회차를 건너뛴다. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout, checkAnchor, type Checkout } from './checkout.server.ts';
import { mediaPending } from './experiment-media-files.server.ts';
import { compareDisk, regularFile } from './worktree.server.ts';
import { difference, readIndex, type Tree } from './objects.server.ts';
import { ObjectName } from './write.values.ts';

export type Tip = { ref: string; commit: string; alias: string };
const scopes = ['refs/heads', 'refs/remotes', 'refs/hub/trash'];
const changed = () => new Error('보존할 참조와 작업 사본을 확인할 수 없습니다.');

/** 변화를 알아야 할 파일과 디렉터리만 고정한다. 마지막 확인과 삭제 사이에는 await가 없다. */
function stamp(path: string): string {
	const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!stat) return '';
	if (stat.isSymbolicLink()) throw changed();
	return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join('/');
}

function watch(paths: Set<string>): () => void {
	const expected = [...paths].map((path) => ({ path, value: stamp(path) }));
	return () => {
		for (const { path, value } of expected) if (stamp(path) !== value) throw changed();
	};
}

/** for-each-ref는 깨진 loose ref를 경고만 하고 생략하기도 한다. 잠금과 별칭, packed-refs도 빠뜨리지 않는다. */
export async function readTips(site: Checkout) {
	checkAnchor(site);
	const { commonDir } = site;
	const paths = new Set<string>();
	const physical = new Set<string>();
	const loose = new Set<string>();
	function scan(name: string) {
		const path = join(commonDir, name);
		paths.add(path);
		const stat = lstatSync(path, { throwIfNoEntry: false });
		if (!stat) return;
		if (!stat.isDirectory() || realpathSync.native(path) !== path) throw changed();
		for (const entry of readdirSync(path, { withFileTypes: true })) {
			const ref = name + '/' + entry.name;
			if (entry.isDirectory()) scan(ref);
			else {
				if (!entry.isFile() || entry.name.endsWith('.lock')) throw changed();
				paths.add(join(commonDir, ref));
				physical.add(ref);
				loose.add(ref);
			}
		}
	}
	for (const part of ['refs', 'refs/hub']) {
		const dir = join(commonDir, part);
		paths.add(dir);
		if (stamp(dir) && !lstatSync(dir).isDirectory()) throw changed();
	}
	for (const scope of scopes) scan(scope);
	const packed = join(commonDir, 'packed-refs');
	paths.add(packed);
	for (const name of ['packed-refs.lock', 'reftable', 'shallow', 'shallow.lock']) {
		const path = join(commonDir, name);
		if (stamp(path)) throw changed();
		paths.add(path);
	}
	paths.add(join(commonDir, 'config'));
	const check = watch(paths);
	const file = regularFile(packed);
	if (file) {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
		for (const line of text.split('\n')) {
			if (!line || line.startsWith('#') || line.startsWith('^')) continue;
			const [oid, ref, ...extra] = line.split(' ');
			if (!ref || extra.length || !ObjectName.parse(oid, site.format)) throw changed();
			if (scopes.some((scope) => ref.startsWith(scope + '/'))) physical.add(ref);
		}
	}
	const listing = await gitText(site.root, [
		'for-each-ref', '--format=%(refname)%00%(objectname)%00%(objecttype)%00%(symref)', ...scopes
	]);
	checkAnchor(site);
	check();
	const tips = new Map<string, Tip>();
	for (const line of listing.split('\n')) {
		const [ref, commit, type, alias, ...extra] = line.split('\0');
		if (extra.length || alias === undefined || type !== 'commit' || !ObjectName.parse(commit, site.format) ||
			!physical.delete(ref) || tips.has(ref)) throw changed();
		if (loose.has(ref)) {
			const bytes = regularFile(join(commonDir, ref))?.bytes;
			const expected = alias ? 'ref: ' + alias : commit;
			if (!bytes || Buffer.from(bytes).toString().replace(/\n$/, '') !== expected) throw changed();
		}
		tips.set(ref, { ref, commit, alias });
	}
	if (physical.size || !tips.has(site.ref)) throw changed();
	for (const { ref, commit, alias } of tips.values()) {
		if (alias && (!ref.startsWith('refs/remotes/') || !alias.startsWith('refs/remotes/') ||
			tips.get(alias)?.commit !== commit)) throw changed();
	}
	return { tips, check };
}

/** 작업 중인 등록·저장·매체 추가·병합을 커밋 목록으로 대신하지 않는다. 막은 폴더를 모두 held로 알린 뒤 멈춘다. */
export async function cleanWorktrees(
	site: Checkout, tips: Map<string, Tip>, trees: Map<string, Tree>, held: (reason: string) => void
) {
	let blocked = false;
	function block(reason: string, path: string) {
		held(reason + ' ' + path);
		blocked = true;
	}
	const { commonDir } = site;
	const registrations = join(commonDir, 'worktrees');
	const admins = new Set([commonDir]);
	if (stamp(registrations)) {
		for (const name of readdirSync(registrations)) admins.add(join(registrations, name));
	}
	const checkRegistrations = watch(new Set([registrations]));
	const records = (await gitText(site.root, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0');
	if (records.pop() !== '' || records.length !== admins.size) throw changed();
	const checks = [checkRegistrations];
	for (const record of records) {
		const [top, head, branch, ...extra] = record.split('\0');
		if (extra.length && branch?.startsWith('branch ')) {
			block('잠갔거나 연결이 끊긴 작업 폴더가 있습니다. git worktree list로 확인하세요.', top.slice(9));
			continue;
		}
		if (extra.length || !top.startsWith('worktree ') || !branch?.startsWith('branch refs/heads/')) throw changed();
		const tip = tips.get(branch.slice(7));
		if (!tip || head !== 'HEAD ' + tip.commit) throw changed();
		const tree = trees.get(tip.commit);
		if (!tree) throw changed();
		const work = await bindCheckout({ root: top.slice(9), commonDir, branch: tip.ref.slice('refs/heads/'.length) });
		if (!admins.delete(work.gitDir)) throw changed();
		const files = new Set([work.root, join(work.gitDir, 'index')]);
		for (const name of tree.keys()) {
			for (let path = join(work.root, name); !files.has(path); path = dirname(path)) files.add(path);
		}
		const stable = watch(files);
		function ready() {
			checkAnchor(work);
			if (mediaPending(work) || ['hub-write.json', 'hub-catchup.json', 'index.lock', 'HEAD.lock', 'MERGE_HEAD',
				'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer'].some(
				(name) => stamp(join(work.gitDir, name)))) {
				held('저장, 그림·영상 추가, 병합이 끝나지 않은 작업 폴더가 있습니다. ' + work.root);
				throw changed();
			}
			stable();
		}
		ready();
		const index = await readIndex(work);
		const disk = await compareDisk(work, tree);
		if (!index || !disk) throw changed();
		// 무시 규칙 뒤에 남은 새 덱·항목·매체는 빈 인덱스로 비교해도 나타나지 않는다.
		const others = await gitText(work.root, ['ls-files', '--others', '-z', '--', 'media', 'decks', 'library', 'themes', 'scenes']);
		// Finder는 폴더를 열어 보기만 해도 .DS_Store를 남긴다. 내용이 아니므로 새로 생긴 것은 정리를 미룰 까닭이 되지 않는다.
		const added = [...disk.different.map(({ text }) => text), ...others.split('\0')].filter((path) =>
			path && (tree.has(path) || basename(path) !== '.DS_Store'));
		const [edited] = [...difference(tree, index), ...added];
		if (edited) block('작업 폴더에 커밋하지 않은 파일이 있습니다. 커밋하거나 옮기세요.', join(work.root, edited));
		checks.push(ready);
	}
	if (blocked) throw changed();
	return () => {
		checkAnchor(site);
		for (const check of checks) check();
	};
}
