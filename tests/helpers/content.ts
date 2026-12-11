import { cp, mkdir, mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURE = fileURLToPath(new URL('../fixtures/content/', import.meta.url));
const LOCK = '.hub-test.lock';

export type FixtureContent = { dir: string; cleanup(): Promise<void> };

// 시험에 쓸 내용 뿌리를 얻는다.
// HUB_TEST_CONTENT 가 없으면 fixture 를 리포 밖 임시 폴더로 복사한다.
// 있으면 그 폴더(실제 내용 리포의 워크트리)에 잠금을 잡고 fixture 를 덮어 넣는다. cleanup 이 원래대로 되돌린다.
export async function copyFixtureContent(): Promise<FixtureContent> {
	const target = process.env.HUB_TEST_CONTENT;
	if (!target) {
		const dir = await mkdtemp(join(tmpdir(), 'ph-content-'));
		await cp(FIXTURE, dir, { recursive: true });
		return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
	}
	return overlay(target);
}

async function overlay(dir: string): Promise<FixtureContent> {
	const lock = join(dir, LOCK);
	try {
		await mkdir(lock);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'EEXIST')
			throw new Error(`다른 시험이 이 내용 폴더를 쓰고 있다(잠금 ${LOCK} 이 있다): ${dir}`, { cause: e });
		throw e;
	}

	const saved = new Map<string, Buffer>();
	const createdFiles: string[] = [];
	const createdDirs: string[] = [];
	let done = false;

	const cleanup = async () => {
		if (done) return;
		done = true;
		try {
			for (const [file, body] of saved) await writeFile(file, body);
			for (const file of createdFiles) await rm(file, { force: true });
			// 깊은 폴더부터 지운다. 새로 만든 폴더라 안에 남은 것도 함께 지운다.
			for (const d of createdDirs.toReversed()) await rm(d, { recursive: true, force: true });
		} finally {
			await rmdir(lock);
		}
	};

	try {
		for (const rel of await listFiles(FIXTURE)) {
			const to = join(dir, rel);
			await makeParents(dir, dirname(to), createdDirs);
			try {
				saved.set(to, await readFile(to));
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
				createdFiles.push(to);
			}
			await writeFile(to, await readFile(join(FIXTURE, rel)));
		}
	} catch (e) {
		await cleanup();
		throw e;
	}
	return { dir, cleanup };
}

// base 아래 target 까지 없는 폴더를 위에서부터 만들고, 만든 폴더를 적는다.
async function makeParents(base: string, target: string, created: string[]): Promise<void> {
	let cur = base;
	for (const part of relative(base, target).split(sep).filter(Boolean)) {
		cur = join(cur, part);
		try {
			await mkdir(cur);
			created.push(cur);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
}

async function listFiles(root: string): Promise<string[]> {
	const entries = await readdir(root, { recursive: true, withFileTypes: true });
	return entries.filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)));
}
