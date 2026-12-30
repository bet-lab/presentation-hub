/** 매번 새로 만든 내용 Git과 그 아래 기기 저장소만 쓴다. 어떤 원격에도 접속하지 않는다. */
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { gitText, withTemporaryIndex } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { cleanupMediaAndRefs, type CleanupMediaPorts } from '../../src/slices/content-landing/cleanup-refs.server.ts';
import { cleanupDeviceMedia } from '../../src/slices/media/cleanup.server.ts';
import { heldMedia, holdMedia, removeUnopened } from '../../src/slices/media/open-media.server.ts';
import { openDeviceMediaStore, openFolderMediaStore } from '../../src/slices/media/store-folder.server.ts';
import { mediaTransferPlan } from '../../src/slices/media/transfer-plan.server.ts';
import { tempDir } from '../helpers/build.ts';

const now = Date.UTC(2030, 4, 1);
const boundary = now - 30 * 86_400_000;
const old = boundary - 1_000;
const deletedAt = new Date(now).toISOString();
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Files = Record<string, string | Buffer>;
function write(path: string, bytes: string | Buffer) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, bytes);
}
function touch(path: string, time: number) {
	utimesSync(path, new Date(time), new Date(time));
}

async function fixture(format = 'sha1') {
	const tmp = await tempDir('hub-cleanup-media-');
	onTestFinished(tmp.cleanup);
	const root = join(tmp.dir, 'live folder');
	mkdirSync(root);
	const git = (...args: string[]) => gitText(root, args);
	await git('init', '--template=', '--initial-branch=main', '--object-format=' + format, '.');
	await git('commit', '--allow-empty', '-m', 'base');
	const base = await git('rev-parse', 'HEAD');
	const commonDir = join(root, '.git');
	const live = { root, commonDir, gitDir: commonDir, branch: 'main' };
	const home = join(commonDir, 'hub', 'media');
	const archives = new Map<string, Awaited<ReturnType<CleanupMediaPorts['readDropArchive']>>>();
	const ports: CleanupMediaPorts = {
		cleanupDeviceMedia, plan: mediaTransferPlan, protectedDropRefs: () => new Set(),
		async readDropArchive(_, ref, commit) {
			const record = archives.get(ref);
			if (!record || record.commit !== commit) throw new Error('unknown archive');
			return record;
		}
	};
	const run = (retentionMs?: number) => inWriteQueue(() => cleanupMediaAndRefs(live, ports, { now: () => now, retentionMs }));
	function device(label: string, mtime = old, type = 'image/svg+xml') {
		const bytes = type === 'image/jpeg' ? Buffer.from([255, 216, 255, ...Buffer.from(label)]) :
			type === 'video/mp4' ? Buffer.from('\0\0\0\0ftypisom' + label) : Buffer.from('<svg>' + label + '</svg>');
		const sha256 = hash(bytes);
		const key = sha256.slice(0, 2) + '/' + sha256;
		const name = 'objects/' + key;
		const path = join(home, name);
		write(path, bytes);
		touch(path, mtime);
		const meta = { ['media/meta/' + key + '.json']: JSON.stringify({ sha256, size: bytes.length, type }) + '\n' };
		return { path, bytes, sha256, name, meta };
	}
	async function commit(files: Files) {
		return withTemporaryIndex(commonDir, async (index) => {
			let input = '';
			for (const [path, text] of Object.entries(files)) {
				const oid = await gitText(root, ['hash-object', '-w', '--stdin'], { input: text });
				input += '100644 ' + oid + '\t' + path + '\0';
			}
			await gitText(root, ['update-index', '-z', '--index-info'], { index, input });
			const tree = await gitText(root, ['write-tree'], { index });
			return git('commit-tree', tree, '-p', base, '-m', 'snapshot');
		});
	}
	async function archive(name: string, archivedAt: number, commit: string) {
		const ref = 'refs/hub/trash/' + name + '/' + archivedAt + '-' + 'e'.repeat(32);
		archives.set(ref, { name, archivedAt, commit, ref });
		await git('update-ref', ref, commit);
		return ref;
	}
	return { live, run, git, device, root, home, base, ports, archive, commit, dir: tmp.dir };
}

it.each(['sha1', 'sha256'])('모든 로컬·원격 추적 브랜치와 보관 ref의 모든 판을 지키고 만료 항목만 기록한다 (%s)', async (format) => {
	const { device, git, commit, archive, base, run, dir } = await fixture(format);
	const local = device('local');
	const remote = device('remote');
	const original = device('original', old, 'video/mp4');
	const poster = device('poster', old, 'image/jpeg');
	const older = device('old poster', old, 'image/jpeg');
	const retained = device('retained');
	const expired = device('expired');
	const orphan = device('orphan');
	const sameTime = device('on boundary', boundary);
	const future = device('future', now + 10_000);
	const other = join(dir, 'other folder', expired.name);
	write(other, expired.bytes);
	touch(other, old);
	await git('update-ref', 'refs/heads/team/draft.1', await commit({ ...local.meta, 'media/meta/.gitkeep': '' }));
	await git('update-ref', 'refs/remotes/other/group/v1.0', await commit(remote.meta));
	await git('symbolic-ref', 'refs/remotes/other/HEAD', 'refs/remotes/other/group/v1.0');
	const active = await archive('recent', boundary + 1, await commit({
		...original.meta, ...poster.meta, ...older.meta,
		['media/derived/' + original.sha256 + '/poster.v1.' + older.sha256 + '.json']: '{}\n',
		['media/derived/' + original.sha256 + '/poster.v2.' + poster.sha256 + '.json']: '{}\n'
	}));
	const exact = await archive('boundary', boundary, await commit(retained.meta));
	const fresh = await archive('fresh', now, base);
	const stale = await archive('stale', boundary - 1, await commit({ ...expired.meta, ...local.meta }));
	await git('pack-refs', '--all');
	expect(await run()).toEqual([
		{ category: 'trash-ref', name: stale, deletedAt },
		...[expired.name, orphan.name].sort().map((name) => ({ category: 'media', name, deletedAt }))
	]);
	const refs = (await git('for-each-ref', '--format=%(refname)', 'refs/hub/trash')).split('\n');
	expect(refs.sort()).toEqual([exact, fresh, active].sort());
	for (const file of [local, remote, original, poster, older, retained, sameTime, future]) {
		expect(readFileSync(file.path)).toEqual(file.bytes);
	}
	expect(readFileSync(other)).toEqual(expired.bytes);
	expect(existsSync(expired.path)).toBe(false);
	expect(existsSync(orphan.path)).toBe(false);
	expect(await run()).toEqual([]);
});

it('큐 외부·잘못된 보관 기간은 거절하고, 사용자 기한 경계를 1ms 넘긴 경우만 정리한다', async () => {
	const { run, device, live, ports, base, archive } = await fixture();
	const file = device('edge', now - 1_000);
	const ref = await archive('old', now - 1_000, base);
	await expect(cleanupMediaAndRefs(live, ports, { now: () => now })).rejects.toThrow(/큐/);
	for (const ms of [0, -1, 1.5, NaN, Infinity, 1_000]) expect(await run(ms)).toEqual([]);
	expect(readFileSync(file.path)).toEqual(file.bytes);
	expect((await run(999)).map(({ name }) => name)).toEqual([ref, file.name]);
});

it('기기 폴더가 없어도 보관 시각이 확인된 ref만 만료시킨다', async () => {
	const { git, run, archive, home, base } = await fixture();
	await git('update-ref', 'refs/hub/trash/legacy', base);
	const stale = await archive('stale', old, base);
	expect(await run()).toEqual([{ category: 'trash-ref', name: stale, deletedAt }]);
	expect(await git('rev-parse', 'refs/hub/trash/legacy')).toBe(base);
	expect(existsSync(home)).toBe(false);
});

it('보관 시각·커밋·미완 기록 중 하나라도 확정하지 못하면 만료 ref와 기기 파일을 그대로 둔다', async () => {
	const { device, git, run, base, archive, ports } = await fixture();
	const file = device('orphan');
	const ref = await archive('stale', old, base);
	const read = ports.readDropArchive;
	ports.protectedDropRefs = () => new Set([ref]);
	expect(await run()).toEqual([]);
	ports.protectedDropRefs = () => { throw new Error('broken'); };
	expect(await run()).toEqual([]);
	ports.protectedDropRefs = () => new Set();
	for (const override of [{ name: 'other' }, { ref: ref + '0' }, { commit: '0'.repeat(40) }, { archivedAt: old - 1 }]) {
		ports.readDropArchive = async (...args) => ({ ...await read(...args), ...override });
		expect(await run()).toEqual([]);
	}
	ports.readDropArchive = async () => { throw new Error('unknown'); };
	expect(await run()).toEqual([]);
	expect(await git('rev-parse', ref)).toBe(base);
	expect(readFileSync(file.path)).toEqual(file.bytes);
});

it('흡수하기 전의 자료는 읽지 못하는 글이 있어도 정리하고, 글에 적힌 매체는 등록 기록이 없어도 남긴다', async () => {
	const { device, commit, run, git, base, archive } = await fixture();
	const [plain, note, escaped, wide, upper, line] = ['plain', 'note', 'escaped', 'wide', 'upper', 'line'].map((label) => device(label));
	const orphan = device('orphan');
	const stale = await archive('stale', old, base);
	await git('update-ref', 'refs/heads/inbox', await commit({
		'library/inbox/README.md': '아직 옮기지 않은 자료',
		'library/inbox/empty.json': '',
		'library/inbox/broken.json': '{',
		'library/inbox/tsconfig.json': '// 주석이 든 설정\n{ "a": "media:print" }',
		'library/inbox/decks/deck-a.json': JSON.stringify({ image: 'media:' + plain.sha256 }),
		'library/inbox/note.json': '{ "note": "원본 media:' + note.sha256 + ' 확인", ',
		'library/inbox/escaped.json': '{"a":"\\u006dedia:' + escaped.sha256 + '"}',
		'library/inbox/wide.json': Buffer.from('\ufeff{"a":"media:' + wide.sha256 + '"}', 'utf16le'),
		'library/inbox/upper.json': '{"a":"media:' + upper.sha256.toUpperCase() + '"}',
		'library/inbox/two\nlines.json': '{"a":"media:' + line.sha256 + '"}'
	}));
	expect((await run()).map(({ name }) => name)).toEqual([stale, orphan.name]);
	for (const file of [plain, note, escaped, wide, upper, line]) expect(readFileSync(file.path)).toEqual(file.bytes);
});

it('JSON의 합계가 Git에서 한 번에 읽을 한도를 넘으면 나눠 읽고, 뒤쪽 파일에 적힌 매체까지 남긴다', async () => {
	const { device, commit, run, git } = await fixture();
	const late = device('late');
	const orphan = device('orphan');
	const large = Buffer.alloc(40 * 1024 * 1024, ' ');
	await git('update-ref', 'refs/heads/inbox', await commit({
		'library/inbox/a.json': large,
		'library/inbox/b.json': Buffer.concat([large, Buffer.from('{"a":"media:' + late.sha256 + '"}')])
	}));
	expect((await run()).map(({ name }) => name)).toEqual([orphan.name]);
	expect(readFileSync(late.path)).toEqual(late.bytes);
});

it('참조를 다 읽지 못했거나 덱·항목에 메타가 빠졌으면 다른 매체와 만료 ref도 지우지 않는다', async () => {
	const { device, commit, run, git, base, archive } = await fixture();
	const missing = device('missing');
	const other = device('other');
	const stale = await archive('stale', old, base);
	const invalid: Files[] = [
		{ 'library/items/image-a.json': JSON.stringify({ data: [{ value: 'media:' + missing.sha256 }] }) },
		{ 'decks/demo/deck.json': '{"a":"\\u006dedia:' + missing.sha256 + '","a":"hidden"}' },
		{ 'decks/broken/deck.json': '{' },
		{ 'decks/two\nlines/deck.json': JSON.stringify({ a: 'media:' + missing.sha256 }) },
		{ ['media/derived/' + missing.sha256 + '/play.v1.' + other.sha256 + '.json']: '{}\n' },
		{ [Object.keys(missing.meta)[0]]: JSON.stringify({ sha256: other.sha256, size: 10, type: 'image/jpeg' }) },
		{ 'media/meta/aa/partial.json': '{}' }
	];
	for (const files of invalid) {
		await git('update-ref', 'refs/remotes/archive/odd.name', await commit(files));
		expect(await run()).toEqual([]);
	}
	expect(await git('rev-parse', stale)).toBe(base);
	for (const { path, bytes } of [missing, other]) expect(readFileSync(path)).toEqual(bytes);
});

it('최종본이 부르는 매체에 등록 기록이 없어도 정리를 멈추지 않고, 기록이 남은 매체는 덱을 지운 뒤에도 지우지 않는다', async () => {
	const { device, git, run, root } = await fixture();
	const kept = device('kept');
	const orphan = device('orphan');
	const folder = 'finals/2026-12-28-1a2b3c4d/';
	const files = {
		...kept.meta, [folder + 'deck.html']: '<!doctype html>', [folder + 'final.json']: '{}',
		[folder + 'deck.json']: JSON.stringify({ a: 'media:' + kept.sha256, b: 'media:' + 'f'.repeat(64) })
	};
	for (const [path, text] of Object.entries(files)) write(join(root, path), text);
	await git('add', '.');
	await git('commit', '-m', 'final');
	expect((await run()).map(({ name }) => name)).toEqual([orphan.name]);
	expect(readFileSync(kept.path)).toEqual(kept.bytes);
});

it('등록 기록이 어느 브랜치에도 없는 매체도 최종본의 덱이 부르면 남기고, 그 최종본을 지운 뒤에만 지운다', async () => {
	const { device, git, run, root } = await fixture();
	const [used, orphan] = [device('used'), device('orphan')];
	const folder = 'finals/2026-12-28-1a2b3c4d/';
	const bodies = { 'deck.html': '<!doctype html>', 'final.json': '{}', 'deck.json': JSON.stringify({ a: 'media:' + used.sha256 }) };
	for (const [file, text] of Object.entries(bodies)) write(join(root, folder + file), text);
	await git('add', '.');
	await git('commit', '-m', 'final');
	expect((await run()).map(({ name }) => name)).toEqual([orphan.name]);
	expect(readFileSync(used.path)).toEqual(used.bytes);
	await git('rm', '-rq', folder);
	await git('commit', '-m', 'remove');
	expect((await run()).map(({ name }) => name)).toEqual([used.name]);
});

it('Git이 목록에서 생략하는 손상된 ref와 잠금, 얕은 저장소를 빈 목록으로 보지 않는다', async () => {
	const { device, live, run, base } = await fixture();
	const file = device('orphan');
	for (const [name, data] of [
		['refs/heads/not-listed', 'bad\n'], ['refs/remotes/a/HEAD', 'ref: refs/remotes/a/gone\n'],
		['refs/hub/trash/damaged', '1'.repeat(40) + '\n'], ['refs/heads/new.lock', ''], ['shallow', base + '\n']
	]) {
		const path = join(live.commonDir, name);
		write(path, data);
		expect(await run()).toEqual([]);
		unlinkSync(path);
		expect(readFileSync(file.path)).toEqual(file.bytes);
	}
	expect((await run()).map(({ name }) => name)).toEqual([file.name]);
});

it('연결한 작업 사본의 진행 중인 등록·복구·저장과 인덱스나 파일만 바뀐 상태를 보존한다', async () => {
	const { run, git, device, dir, home } = await fixture();
	const file = device('kept');
	const copy = join(dir, 'another worktree');
	await git('worktree', 'add', '-b', 'copy', copy);
	const admin = await gitText(copy, ['rev-parse', '--absolute-git-dir']);
	for (const marker of ['hub-media-add.json', 'hub-collect.json', 'hub-write.json', 'hub-catchup.json', 'index.lock']) {
		const path = join(admin, marker);
		write(path, 'broken');
		expect(await run()).toEqual([]);
		unlinkSync(path);
	}
	const tmp = join(home, 'tmp', 'receiving');
	write(tmp, 'partial');
	expect(await run()).toEqual([]);
	unlinkSync(tmp);
	const deck = join(copy, 'decks/demo/deck.json');
	write(deck, JSON.stringify({ src: 'media:' + file.sha256 }));
	expect(await run()).toEqual([]);
	await gitText(copy, ['add', '.']);
	unlinkSync(deck);
	expect(await run()).toEqual([]);
	expect(readFileSync(file.path)).toEqual(file.bytes);
	await gitText(copy, ['reset', '--quiet', 'HEAD', '--', 'decks']);
	expect((await run()).map(({ name }) => name)).toEqual([file.name]);
});

it('끊긴 게시와 오래된 임시 파일은 회수한 뒤 정리한다. 방금 쓴 임시 파일이 있으면 그 회차를 미룬다', async () => {
	const { run, device, home } = await fixture();
	const file = device('published');
	const temporary = (name: string) => join(home, 'tmp', name);
	mkdirSync(temporary(''));
	linkSync(file.path, temporary('11111111-2222-4333-8444-555555555555'));
	write(temporary('4321-0123456789abcdef'), 'stopped');
	touch(temporary('4321-0123456789abcdef'), old);
	write(temporary('4321-fedcba9876543210'), 'receiving');
	touch(temporary('4321-fedcba9876543210'), now - 1_000);
	expect(await run()).toEqual([]);
	expect(readdirSync(temporary(''))).toEqual(['4321-fedcba9876543210']);
	unlinkSync(temporary('4321-fedcba9876543210'));
	expect((await run()).map(({ name }) => name)).toEqual([file.name]);
	expect(existsSync(file.path)).toBe(false);
});

it.each(['new', 'moved', 'pending', 'worktree'])('판정과 만료 사이의 변경으로부터 원본과 ref를 보호한다 (%s)', async (kind) => {
	const { run, git, device, archive, commit, ports, base, root } = await fixture();
	const file = device('late');
	const ref = await archive('stale', old, base);
	const next = await commit(file.meta);
	const read = ports.readDropArchive;
	let reads = 0;
	ports.readDropArchive = async (...args) => {
		const record = await read(...args);
		if (++reads === 2) {
			if (kind === 'new') await git('update-ref', 'refs/heads/just-created', next);
			if (kind === 'moved') await git('update-ref', ref, next, base);
			if (kind === 'pending') ports.protectedDropRefs = () => new Set([ref]);
			if (kind === 'worktree') write(join(root, 'decks/late/deck.json'), '{}');
		}
		return record;
	};
	expect(await run()).toEqual([]);
	expect(reads).toBe(2);
	expect(await git('rev-parse', ref)).toBe(kind === 'moved' ? next : base);
	expect(readFileSync(file.path)).toEqual(file.bytes);
});

it.each(['file', 'directory', 'link', 'mtime', 'bytes'])('목록을 고정한 뒤 파일이나 그 위의 경로가 바뀌면 지우지 않는다 (%s)', async (kind) => {
	const { run, device, ports, dir } = await fixture();
	const file = device('one');
	const copy = join(dir, 'copy');
	let changed = false;
	ports.plan = (files) => {
		changed = true;
		if (kind === 'directory') {
			renameSync(dirname(file.path), copy);
			mkdirSync(dirname(file.path));
			renameSync(join(copy, file.sha256), file.path);
		} else if (kind === 'link') {
			renameSync(dirname(file.path), copy);
			symlinkSync(copy, dirname(file.path));
		} else if (kind === 'mtime') touch(file.path, now);
		else {
			if (kind === 'file') renameSync(file.path, copy);
			write(file.path, kind === 'file' ? file.bytes : Buffer.from('<svg>two</svg>'));
			touch(file.path, old);
		}
		return mediaTransferPlan(files);
	};
	expect(await run()).toEqual([]);
	expect(changed).toBe(true);
	expect(readFileSync(file.path).toString()).toBe(kind === 'bytes' ? '<svg>two</svg>' : file.bytes.toString());
});

it('이름·형식·바이트가 맞는 단독 일반 파일만 정리한다. 잘못 연결한 공용 경로와 외부 파일에는 쓰지 않는다', async () => {
	const { run, live, device, home, ports, dir } = await fixture();
	const file = device('good');
	const corrupt = device('bad');
	write(corrupt.path, file.bytes);
	touch(corrupt.path, old);
	const bytes = Buffer.from('unmanaged');
	const key = hash(bytes);
	const foreign = join(home, 'objects', key.slice(0, 2), key);
	write(foreign, bytes);
	touch(foreign, old);
	const external = join(dir, 'external');
	linkSync(file.path, external);
	expect(await run()).toEqual([]);
	unlinkSync(external);
	renameSync(file.path, external);
	symlinkSync(external, file.path);
	expect(await run()).toEqual([]);
	unlinkSync(file.path);
	renameSync(external, file.path);
	await inWriteQueue(async () => {
		expect(await cleanupMediaAndRefs({ ...live, commonDir: dir }, ports, { now: () => now })).toEqual([]);
	});
	expect((await run()).map(({ name }) => name)).toEqual([file.name]);
	expect(readFileSync(corrupt.path)).toEqual(file.bytes);
	expect(readFileSync(foreign)).toEqual(bytes);
});

it('ref가 만료된 직후 새 원격 추적 브랜치가 생기면 실제로 지운 ref만 기록한다', async () => {
	const { run, git, device, archive, commit, ports } = await fixture();
	const file = device('late');
	const tip = await commit(file.meta);
	const ref = await archive('stale', old, tip);
	ports.cleanupDeviceMedia = (live, before, review) => cleanupDeviceMedia(live, before, async (ready) => {
		const result = await review(ready);
		return {
			keep: result.keep,
			async finish() {
				const confirm = await result.finish();
				await git('update-ref', 'refs/remotes/new/team', tip);
				return confirm;
			}
		};
	});
	expect(await run()).toEqual([{ category: 'trash-ref', name: ref, deletedAt }]);
	expect(readFileSync(file.path)).toEqual(file.bytes);
});

it('참조와 바이트를 확인하는 사이에 연 문서의 매체도 남긴다', async () => {
	const { run, device, home, ports } = await fixture();
	const before = device('opened before');
	const during = device('opened during review');
	const orphan = device('orphan');
	await holdMedia(home, [before.sha256]);
	ports.cleanupDeviceMedia = (live, cutoff, review) => cleanupDeviceMedia(live, cutoff, async (ready) => {
		const result = await review(ready);
		return {
			keep: result.keep,
			async finish() {
				const confirm = await result.finish();
				await holdMedia(home, [during.sha256]);
				return confirm;
			}
		};
	});
	expect((await run()).map(({ name }) => name)).toEqual([orphan.name]);
	for (const file of [before, during]) expect(readFileSync(file.path)).toEqual(file.bytes);
});

it('끝난 서버의 표식은 처음 확인한 때부터 한 기한을 더 남기고, 모르는 이름은 건드리지 않는다', async () => {
	const { device, home } = await fixture();
	const [ended, file] = [device('ended'), device('file')];
	const marks = join(home, 'open');
	const minute = 60_000;
	expect(heldMedia(home, Date.now())).toEqual(new Set());
	await holdMedia(home, ['f'.repeat(64), 'not-a-hash']);
	expect(existsSync(marks)).toBe(false);
	// 운영체제가 줄 수 있는 범위에서 가장 큰 번호라 도는 프로세스가 없다.
	const mark = join(marks, ended.sha256 + '-2147483647');
	mkdirSync(mark, { recursive: true });
	touch(mark, old - 1_000_000_000_000);
	write(join(marks, file.sha256 + '-1'), '');
	write(join(marks, '.DS_Store'), '');
	/** 정리가 남길 해시를 받는다. */
	const round = (before: number) => {
		let kept = new Set<string>();
		removeUnopened(home, before, (held) => { kept = held; });
		return kept;
	};
	expect(round(Date.now() - minute)).toEqual(new Set([ended.sha256, file.sha256]));
	expect(readdirSync(marks).sort()).toEqual(['.DS_Store', ended.sha256, file.sha256 + '-1'].sort());
	expect(round(Date.now() - minute)).toEqual(new Set([ended.sha256, file.sha256]));
	expect(round(Date.now() + minute)).toEqual(new Set([file.sha256]));
	expect(existsSync(join(marks, ended.sha256))).toBe(false);
});

it.each(['표식 폴더가 링크', '끝난 정리의 알림에 파일이 있음'])('여는 요청과 정리가 허브가 만들지 않은 파일을 지우지 않는다 (%s)', async (kind) => {
	const { run, device, home, dir } = await fixture();
	const file = device('opened');
	const marks = join(home, 'open');
	const linked = kind === '표식 폴더가 링크';
	const real = linked ? join(dir, 'outside') : marks;
	const kept = join(real, 'cleanup-2147483647', 'mine.txt');
	write(kept, '사용자의 파일');
	if (linked) symlinkSync(real, marks);
	if (linked) await expect(holdMedia(home, [file.sha256])).rejects.toThrow();
	else await holdMedia(home, [file.sha256]);
	expect(await run()).toEqual([]);
	expect(readFileSync(kept, 'utf8')).toBe('사용자의 파일');
	expect(readFileSync(file.path)).toEqual(file.bytes);
	if (linked) expect(readdirSync(real)).toEqual(['cleanup-2147483647']);
});

it.each(['media', 'hub'])('기기 저장소의 상위 폴더 %s가 링크면 링크 너머에 표식을 만들지 않고 정리도 하지 않는다', async (part) => {
	const { run, device, home, dir } = await fixture();
	const file = device('opened');
	const at = part === 'media' ? home : dirname(home);
	const outside = join(dir, 'outside');
	renameSync(at, outside);
	symlinkSync(outside, at);
	const media = part === 'media' ? outside : join(outside, 'media');
	const before = readdirSync(media);
	await holdMedia(home, [file.sha256]);
	expect(() => removeUnopened(home, now, () => {})).toThrow();
	expect(await run()).toEqual([]);
	expect(readdirSync(media)).toEqual(before);
	expect(readFileSync(file.path)).toEqual(file.bytes);
});

it('다른 허브가 지우는 동안에는 문서를 내주지 않고 기다리며, 지우는 쪽은 표식을 읽기 전에 그 사실을 알린다', async () => {
	const { run, device, home, ports } = await fixture();
	const file = device('shared');
	const marks = join(home, 'open');
	const own = join(marks, 'cleanup-' + process.pid);
	// 이 시험이 도는 동안 살아 있는 다른 프로세스를 다른 허브로 쓴다.
	const other = join(marks, 'cleanup-' + process.ppid);
	mkdirSync(other, { recursive: true });
	expect(await run()).toEqual([]);
	expect(readFileSync(file.path)).toEqual(file.bytes);
	let opened = false;
	const opening = holdMedia(home, [file.sha256]).then(() => { opened = true; });
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(opened).toBe(false);
	expect(existsSync(join(marks, file.sha256 + '-' + process.pid))).toBe(true);
	rmdirSync(other);
	await opening;
	expect(await run()).toEqual([]);

	rmdirSync(join(marks, file.sha256 + '-' + process.pid));
	const seen: boolean[] = [];
	ports.cleanupDeviceMedia = (live, cutoff, review) => cleanupDeviceMedia(live, cutoff, async (ready) => {
		const result = await review(ready);
		return {
			keep: result.keep,
			async finish() {
				const confirm = await result.finish();
				return () => {
					seen.push(existsSync(own));
					confirm();
				};
			}
		};
	});
	mkdirSync(join(marks, 'cleanup-2147483647'));
	expect((await run()).map(({ name }) => name)).toEqual([file.name]);
	expect(seen).toEqual([true]);
	expect(readdirSync(marks)).toEqual([]);
});

it('일부 해시만 받은 판정과 부분 복제 설정은 보존하고 완전한 목록으로 재시도한다', async () => {
	const { run, device, git, commit, ports } = await fixture();
	const used = device('keep');
	const orphan = device('unused');
	await git('update-ref', 'refs/heads/other', await commit(used.meta));
	ports.plan = () => [];
	expect(await run()).toEqual([]);
	ports.plan = mediaTransferPlan;
	await git('config', 'remote.example.promisor', 'true');
	expect(await run()).toEqual([]);
	await git('config', '--unset', 'remote.example.promisor');
	expect((await run()).map(({ name }) => name)).toEqual([orphan.name]);
	expect(readFileSync(used.path)).toEqual(used.bytes);
});

it('무시 규칙에 가려진 새 메타 파일과 가정상 변경되지 않는 덱도 확인한다', async () => {
	const { run, git, device, root } = await fixture();
	const object = device('draft');
	const path = join(root, 'decks/one/deck.json');
	write(join(root, '.gitignore'), 'media/meta/\n');
	write(path, '{}');
	await git('add', '.');
	await git('commit', '-m', 'tracked');
	const meta = join(root, Object.keys(object.meta)[0]);
	write(meta, Object.values(object.meta)[0]);
	expect(await run()).toEqual([]);
	unlinkSync(meta);
	await git('update-index', '--assume-unchanged', 'decks/one/deck.json');
	write(path, JSON.stringify({ image: 'media:' + object.sha256 }));
	expect(await git('status', '--porcelain')).toBe('');
	expect(await run()).toEqual([]);
	expect(readFileSync(object.path)).toEqual(object.bytes);
});

it('저장소로 들인 원본·파생본은 보관 ref가 만료된 뒤 기기에서만 지운다. main과 다른 저장소는 유지한다', async () => {
	const { live, dir, home, git, commit, archive, run } = await fixture();
	const device = await openDeviceMediaStore(live.root, async () => live);
	const folder = join(dir, 'second-store');
	mkdirSync(folder);
	const second = await openFolderMediaStore(folder);
	async function put(type: string, bytes: Buffer) {
		const sha256 = hash(bytes);
		const name = 'objects/' + sha256.slice(0, 2) + '/' + sha256;
		const object = { sha256, type, size: bytes.length };
		async function* chunks() { yield bytes; }
		await device.put(object, chunks());
		await second.put(object, chunks());
		for (const root of [home, folder]) touch(join(root, name), old);
		const path = 'media/meta/' + sha256.slice(0, 2) + '/' + sha256 + '.json';
		return { sha256, name, path, text: JSON.stringify(object) + '\n' };
	}
	const liveImage = await put('image/svg+xml', Buffer.from('<svg/>'));
	write(join(live.root, liveImage.path), liveImage.text);
	await git('add', '.');
	await git('commit', '-m', 'live image');
	const video = await put('video/mp4', Buffer.from('\0\0\0\0ftypisom'));
	const poster = await put('image/jpeg', Buffer.from([255, 216, 255]));
	const ref = await archive('demo', boundary, await commit({
		[video.path]: video.text, [poster.path]: poster.text,
		['media/derived/' + video.sha256 + '/poster.v1.' + poster.sha256 + '.json']: '{}\n',
		'decks/demo/deck.json': JSON.stringify({ segments: [{ props: { clip: 'media:' + video.sha256 } }] })
	}));
	expect(await run()).toEqual([]);
	expect(await device.list()).toEqual(await second.list());
	expect((await run(now - boundary - 1)).map(({ name }) => name)).toEqual([ref, ...[video.name, poster.name].sort()]);
	expect(await device.list()).toEqual([liveImage.sha256]);
	expect(await second.list()).toEqual([liveImage.sha256, video.sha256, poster.sha256].sort());
	expect(await git('status', '--porcelain')).toBe('');
});

it('발표에서 제외한 장만 쓰는 그림은 정리 뒤에도 바이트가 그대로 남는다', async () => {
	const { device, git, commit, run } = await fixture();
	const kept = device('kept');
	const gone = device('unused');
	const deck = {
		v: 1, id: 'talk', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default',
		segments: [{ id: 'cover', skip: true, scene: 'full-image', sceneVersion: 2, seed: 1, props: { image: 'media:' + kept.sha256 }, beats: [] }]
	};
	await git('update-ref', 'refs/heads/topic', await commit({ ...kept.meta, 'decks/talk/deck.json': JSON.stringify(deck) }));
	expect(await run()).toEqual([{ category: 'media', name: gone.name, deletedAt }]);
	expect(readFileSync(kept.path)).toEqual(kept.bytes);
});
