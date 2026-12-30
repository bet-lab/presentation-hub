/** 강제 종료 뒤에도 서버의 작업과 실제 출력 자식이 만든 파일임을 모두 확인할 수 있을 때만 회수한다. */
import { createHash } from 'node:crypto';
import {
	closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, readlinkSync, realpathSync,
	rmdirSync, statSync, unlinkSync, writeSync, type BigIntStats
} from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { volume } from '../../platform/volume.server.ts';
import { withPublicationLock } from './bake-publish-lock.server.ts';

/** prefix는 허브와 내용 뿌리 및 덱 id에 묶인 보관본 이름의 앞부분이다. */
type Shelf = { dir: string; prefix: string };
const jobPattern = /^([1-9]\d{0,9})-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
const pair = ['deck.html', 'deck.zip'];
const digest = (fields: unknown[]) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const stat = (path: string) => lstatSync(path, { bigint: true });

/** 폴더의 내용이 바뀌거나 파일을 쓰는 중에도 유지되는 식별값이다. 다른 사용자와 하드 링크는 받지 않는다. */
function identity(info: BigIntStats): string {
	if (!process.getuid || info.uid !== BigInt(process.getuid()) || (!info.isDirectory() && info.nlink !== 1n)) {
		throw new Error('작업 파일의 소유자를 확인할 수 없다');
	}
	return [volume(info.dev), info.ino, info.birthtimeNs, info.mode, info.uid].join(':');
}

/** 쓰기가 끝난 뒤에는 같은 파일에 같은 길이로 덮어쓴 경우도 구분한다. */
const stamp = (info: BigIntStats) => [identity(info), info.size, info.ctimeNs, info.mtimeNs].join(':');
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const maxMarkBytes = 10 + 2 * (1 + 64); // PID와 콜론으로 구분한 해시 두 개

/** 기기 이름과 로컬 실행 파일의 식별값을 함께 묶는다. 실행 환경이 바뀌어도 확인을 생략하지 않는다. */
function machine(): string {
	const node = statSync(process.execPath, { bigint: true });
	return digest([hostname(), process.execPath, volume(node.dev), String(node.ino), String(node.birthtimeNs)]);
}

/** 권한 부족, PID 재사용, 아직 살아 있는 자식 그룹은 모두 보존한다. 신호는 보내지 않는다. */
function gone(pid: number): boolean {
	if (process.platform === 'win32' || !Number.isInteger(pid) || pid <= 1 || pid > 0x7fffffff) return false;
	return [pid, -pid].every((target) => {
		try {
			process.kill(target, 0);
			return false;
		} catch (error) {
			return error instanceof Error && 'code' in error && error.code === 'ESRCH';
		}
	});
}

/** 표식은 새 일반 파일에만 쓴다. 파일 자체를 바꿔 끼워도 같은 표식으로 읽히지 않는다. */
function mark(path: string, makeText: (key: string) => string) {
	const fd = openSync(path, 'wx', 0o600);
	try {
		const key = identity(fstatSync(fd, { bigint: true }));
		const text = makeText(key);
		writeSync(fd, text);
		return { key, text };
	} finally {
		closeSync(fd);
	}
}

/** 회수의 근거가 되는 표식은 정해진 크기의 일반 파일이어야 한다. */
function readMark(path: string) {
	const info = stat(path);
	const key = identity(info);
	if (!info.isFile() || info.size > maxMarkBytes) throw new Error('잘못된 작업 표식');
	const fd = openSync(path, readFlags);
	try {
		const bytes = Buffer.alloc(Number(info.size));
		if (stamp(fstatSync(fd, { bigint: true })) !== stamp(info) || readSync(fd, bytes) !== bytes.length ||
			stamp(stat(path)) !== stamp(info)) throw new Error('작업 표식이 바뀌었다');
		return { key, text: bytes.toString('utf8') };
	} finally {
		closeSync(fd);
	}
}

/** 쓰는 동안에는 빈 표식을 둔다. 마지막 조각까지 쓴 핸들과 경로가 같을 때만 내용 해시를 함께 확정한다. */
export function beginBakeWriter(target: string, fd: number) {
	const root = dirname(dirname(target));
	const job = basename(root).slice('.staging-'.length);
	if (basename(dirname(target)) !== 'latest' || !basename(root).startsWith('.staging-') || !jobPattern.test(job)) return;
	try {
		if (!/^[0-9a-f]{64}$/.test(readMark(join(dirname(root), '.work-' + job)).text)) return;
		const path = target + '.writer';
		const marker = openSync(path, 'wx', 0o600);
		return (hash: string | undefined) => {
			try {
				if (!hash) return;
				const file = stamp(fstatSync(fd, { bigint: true }));
				const receipt = fstatSync(marker, { bigint: true });
				if (file !== stamp(stat(target)) || receipt.size !== 0n || stamp(receipt) !== stamp(stat(path))) return;
				const proof = digest([machine(), process.pid, target, file, hash, identity(receipt)]);
				writeSync(marker, [process.pid, hash, proof].join(':'));
			} catch {
				// 불완전한 표식으로는 회수할 수 없다.
			} finally {
				closeSync(marker);
			}
		};
	} catch {
		// 작성자를 증명하지 못해도 출력을 계속한다. 중단되면 회수하지 않는다.
	}
}

/** 작성자의 표식이 지금의 파일과 맞는지 검사한다. 끝난 작업의 회수라면 해당 PID와 그룹도 비어야 한다. */
function writer(target: string, interrupted: boolean) {
	const path = target + '.writer';
	const { key, text } = readMark(path);
	const [owner, hash] = text.split(':');
	const pid = Number(owner);
	const file = stat(target);
	const version = stamp(file);
	if (!file.isFile() || !hash || !/^[0-9a-f]{64}$/.test(hash) ||
		text !== [pid, hash, digest([machine(), pid, target, version, hash, key])].join(':') ||
		((interrupted || pid !== process.pid) && !gone(pid))) {
		throw new Error('굽기 파일의 작성자를 확인할 수 없다');
	}
	return { path, target, version, hash };
}

/** 중단된 출력만 잠금 밖에서 한 번 읽는다. 읽는 동안 열린 파일이나 그 이름이 바뀌면 버리지 않는다. */
async function unchangedOutput({ target, version, hash }: ReturnType<typeof writer>): Promise<boolean> {
	const handle = await open(target, readFlags);
	try {
		const opened = await handle.stat({ bigint: true });
		if (!opened.isFile() || stamp(opened) !== version || !opened.size || opened.size > Number.MAX_SAFE_INTEGER) return false;
		const contents = createHash('sha256');
		const stream = handle.createReadStream({ autoClose: false, end: Number(opened.size) - 1 });
		for await (const bytes of stream) contents.update(bytes);
		return contents.digest('hex') === hash && stamp(await handle.stat({ bigint: true })) === version && stamp(stat(target)) === version;
	} finally {
		await handle.close();
	}
}

/** 게시 준비 때는 서버가 기다린 작성자의 표식만 회수한다. 알 수 없는 항목은 보관 검사가 거절한다. */
export function finishBakeWriters(dir: string): void {
	for (const file of pair) {
		try {
			const target = join(dir, file);
			if (realpathSync(dir) === dir && lstatSync(target + '.writer', { throwIfNoEntry: false })) unlinkSync(writer(target, false).path);
		} catch {
			// 바뀐 경로나 표식은 남겨 둔다.
		}
	}
}

/** 완성된 판은 포인터와 출력·기록, 통과본 링크까지 게시 준비 때와 같아야 한다. */
function sealed(root: string, pointer: string): string[] {
	const info = stat(pointer);
	if (!info.isSymbolicLink() || readlinkSync(pointer) !== basename(root)) throw new Error('다른 게시 링크');
	const links = [identity(info)];
	const passed = join(root, 'last-passed');
	const retained = lstatSync(passed, { bigint: true, throwIfNoEntry: false });
	if (retained) {
		if (!retained.isSymbolicLink()) throw new Error('다른 통과본');
		links.push(identity(retained), readlinkSync(passed));
	}
	return [...links, ...[...pair, 'completion.json'].map((name) => {
		const file = lstatSync(join(root, 'latest', name), { bigint: true, throwIfNoEntry: false });
		if (!file && name === 'deck.html') return '';
		if (!file) throw new Error('게시 파일이 없다');
		if (!file.isFile()) throw new Error('게시 파일이 바뀌었다');
		return stamp(file);
	})];
}

function folders(root: string): string {
	const dir = join(root, 'latest');
	const parent = stat(root);
	const output = stat(dir);
	if (!parent.isDirectory() || !output.isDirectory() || realpathSync(dir) !== dir) throw new Error('작업 폴더가 바뀌었다');
	return digest([identity(stat(dirname(root))), identity(parent), identity(output)]);
}

/** 이름·실제 폴더·기기·소유자와 난수가 모두 일치해야 한다. 파일 이름만으로 소유권을 판단하지 않는다. */
function proof(home: Shelf, job: string, root: string, key: string): string {
	const ready = basename(root) !== '.staging-' + job;
	return digest([machine(), home.prefix, job, key, root, folders(root),
		ready ? sealed(root, join(home.dir, '.next-' + job)) : null]);
}

/** 게시 준비로 폴더가 옮겨지면 표식도 새 상태에 묶는다. 표식 작성 실패로 굽기 자체를 실패시키지 않는다. */
export function beginBakeWork(home: Shelf, job: string, root: string) {
	const path = join(home.dir, '.work-' + job);
	let checked: ReturnType<typeof mark> | undefined;
	let original: string | undefined;
	const clear = () => {
		try {
			if (!checked || realpathSync(home.dir) !== home.dir) return;
			const found = readMark(path);
			if (found.key !== checked.key || found.text !== checked.text) return;
			unlinkSync(path);
			checked = undefined;
		} catch {
			// 다른 파일로 바뀌었거나 이미 없다.
		}
	};
	const record = (folder: string) => {
		try {
			if (folder === root) original = folders(root);
			else if (!checked) return;
			if (!original || folders(folder) !== original) return;
			clear();
			if (checked) return;
			checked = mark(path, (key) => proof(home, job, folder, key));
		} catch {
			// 표식이 없거나 불완전하면 재시작 때 회수하지 않는다.
		}
	};
	record(root);
	// 취소한 서버 자신만 종료 검사 대신 발급한 표식 원본을 대조할 수 있다.
	const discard = async (reserved: () => Promise<Set<string>>) => {
		if (!checked) return;
		const work = inspect(home, job, checked);
		if (!work || !await verified(work)) return;
		const owner = checked;
		await withPublicationLock(home.dir, async () => {
			const keep = await reserved();
			if (!keep.has(work.name)) removeUnchanged(home, work, owner);
		});
	};
	return { record, clear, discard };
}

/** 정확히 열거한 파일만 받는다. 작성자 표식이 하나라도 빠진 미완성 작업은 남긴다. */
function interruptedFiles(dir: string, ready: boolean, interrupted: boolean) {
	const names = readdirSync(dir);
	const files = pair.filter((file) => names.includes(file));
	if (ready) files.push('completion.json');
	if (!files.length) throw new Error('작성자를 확인할 수 없다');
	const targets = files.map((file) => join(dir, file));
	const writers = ready ? [] : targets.map((target) => writer(target, interrupted));
	const allowed = ready ? targets : writers.flatMap(({ target, path }) => [target, path]);
	if (names.length !== allowed.length || names.some((name) => !allowed.includes(join(dir, name)))) throw new Error('모르는 작업 파일');
	return { files: allowed, writers };
}

/** 소유자와 작업 자리, 작성자가 모두 확인되는 중단 작업의 정확한 목록을 만든다. */
function inspect(home: Shelf, job: string, own?: ReturnType<typeof mark>) {
	const match = jobPattern.exec(job);
	if (!match) return null;
	try {
		const marker = join(home.dir, '.work-' + job);
		const pointer = join(home.dir, '.next-' + job);
		const ready = !!lstatSync(pointer, { throwIfNoEntry: false });
		const name = ready ? readlinkSync(pointer) : '.staging-' + job;
		const prefix = home.prefix + match[2] + '-';
		if (ready && (!name.startsWith(prefix) || !/^[0-9a-f]{64}$/.test(name.slice(prefix.length)))) return null;
		const root = join(home.dir, name);
		const dir = join(root, 'latest');
		const { key, text } = readMark(marker);
		if (text !== proof(home, job, root, key)) return null;
		const pid = Number(match[1]);
		if (own ? pid !== process.pid || own.key !== key || own.text !== text : !gone(pid)) return null;
		const names = readdirSync(root);
		if (names.some((item) => item !== 'latest' && !(ready && item === 'last-passed'))) return null;
		const { files, writers } = interruptedFiles(dir, ready, !own);
		const retained = names.includes('last-passed');
		const paths = [root, dir, marker, ...files];
		if (ready) paths.push(pointer);
		if (retained) paths.push(join(root, 'last-passed'));
		const version = digest([text, ...paths.map((path) => [path, stamp(stat(path))])]);
		return { job, marker, version, pointer, ready, name, root, dir, files, writers, retained };
	} catch {
		return null;
	}
}

type Inspected = NonNullable<ReturnType<typeof inspect>>;

async function verified({ writers }: Inspected): Promise<boolean> {
	const checks = await Promise.all(writers.map((file) => unchangedOutput(file).catch(() => false)));
	return checks.every(Boolean);
}

/** 각 출력이 사라진 다음 그 작성자 표식을, 폴더와 링크까지 사라진 다음 작업 표식을 지운다. */
function removeUnchanged(home: Shelf, { job, version, name }: Inspected, own?: ReturnType<typeof mark>) {
	const work = inspect(home, job, own);
	if (!work || work.version !== version || work.name !== name) return;
	for (const file of work.files) unlinkSync(file);
	rmdirSync(work.dir);
	if (work.retained) unlinkSync(join(work.root, 'last-passed'));
	rmdirSync(work.root);
	if (work.ready) unlinkSync(work.pointer);
	unlinkSync(work.marker);
}

/** 복원·게시 때만 살핀다. 잠금 안에서 PID·폴더·파일·표식을 다시 검사하고 열거한 항목만 지운다. */
export async function recoverBakeWork(home: Shelf, reserved: () => Promise<Set<string>>): Promise<void> {
	try {
		const jobs: Inspected[] = [];
		for (const name of await readdir(home.dir)) {
			if (!name.startsWith('.work-')) continue;
			const work = inspect(home, name.slice(6));
			if (work && await verified(work)) jobs.push(work);
		}
		if (!jobs.length) return;
		await withPublicationLock(home.dir, async () => {
			const keep = await reserved();
			for (const work of jobs) {
				if (keep.has(work.name)) continue;
				try {
					removeUnchanged(home, work);
				} catch {
					// 다른 작업의 복원이나 게시에는 영향을 주지 않는다.
				}
			}
		});
	} catch {
		// 잠금 또는 목록을 확인하지 못하면 아무것도 회수하지 않는다.
	}
}
