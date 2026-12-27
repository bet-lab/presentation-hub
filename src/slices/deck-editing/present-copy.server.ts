/**
 * 발표 사본. 저장이 끝나지 않은 덱으로 발표할 때, 누른 순간의 덱을 콘텐츠 리포가 아니라 허브의 데이터 폴더에 적어 둔다.
 * 발표 화면을 새로고침하면 그 편집이 저장된 뒤에는 저장된 덱을 연다. 발표자 보기와 두 카드, 전체 보기는 저장된 뒤에도 자기를 연 발표
 * 화면과 같은 사본을 읽는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const NAME = /^[0-9a-f]{64}$/;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** 덱 하나. workspace가 없으면 라이브다. */
type Place = { id: string; workspace?: string };
/** before는 이 편집이 아직 들어 있지 않은 판의 태그들이다. 저장된 덱이 이 가운데 하나인 동안에는 사본이 더 새것이다. 비었으면 저장됐다. */
type Copy = { before: string[]; text: string };

/** 읽지 못했거나 꼴이 깨진 사본은 없는 것으로 본다. */
async function readCopy(file: string): Promise<Copy | null> {
	try {
		const value: unknown = JSON.parse(await readFile(file, 'utf8'));
		return value && typeof value === 'object' && 'before' in value && Array.isArray(value.before) && 'text' in value && typeof value.text === 'string'
			? { before: value.before.map(String), text: value.text } : null;
	} catch {
		return null;
	}
}

export function createPresentCopies({ dataDir, contentRoot }: { dataDir: string; contentRoot: string }) {
	const root = join(dataDir, 'presents');
	/** 데이터 폴더를 함께 쓰는 다른 허브나 같은 이름의 다른 덱과 섞이지 않게 한다. */
	const folder = ({ id, workspace }: Place) => join(root, hash(JSON.stringify([contentRoot, workspace ?? null, id])));

	/** 지운 지 오래된 덱의 폴더까지 함께 본다. 하나를 지우지 못해도 발표를 막지 않는다. */
	async function sweep() {
		for (const deck of await readdir(root)) {
			for (const name of await readdir(join(root, deck))) {
				const file = join(root, deck, name);
				if (Date.now() - (await stat(file)).mtimeMs > KEEP_MS) await rm(file, { force: true });
			}
		}
	}

	async function replace(dir: string, name: string, body: string) {
		const temp = join(dir, randomUUID() + '.tmp');
		await writeFile(temp, body, { mode: 0o600 });
		await rename(temp, join(dir, name));
	}

	/** 사본의 이름을 돌려준다. 같은 내용을 다시 적으면 같은 이름이다. */
	async function keep(place: Place, copy: Copy): Promise<string> {
		const dir = folder(place);
		const body = JSON.stringify(copy);
		const name = hash(body);
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await replace(dir, name + '.json', body);
		await sweep().catch(() => undefined);
		return name;
	}

	/** 주소에 적힌 이름의 사본. 이름이 없거나 사본이 없으면 undefined다. fresh를 주면 그 편집이 아직 저장되지 않았을 때만 준다. */
	async function read(
		place: Place, name: string | null, fresh: (copy: Copy) => boolean | Promise<boolean> = () => true
	): Promise<{ name: string; text: string } | undefined> {
		if (name === null || !NAME.test(name)) return undefined;
		const file = join(folder(place), name + '.json');
		const copy = await readCopy(file);
		if (!copy || !await fresh(copy)) return undefined;
		const time = new Date();
		await utimes(file, time, time).catch(() => undefined);
		return { name, text: copy.text };
	}

	/** 발표 화면이 열 사본. 저장된 덱을 열 때면 undefined다. saved는 지금 저장된 덱의 태그를 읽고, 덱이 지워졌으면 null을 준다. */
	const open = (place: Place, name: string | null, saved: () => Promise<string | null>) => read(place, name, async ({ before }) => {
		if (!before.length) return false;
		const tag = await saved();
		return tag === null || before.includes(tag);
	});

	/** 덱을 저장했다. 그 판에 든 편집의 사본에 저장됐다고 적는다. 적지 않으면 뒤에 앞의 판으로 되돌렸을 때 되돌린 편집이 다시 보인다. */
	async function saved(place: Place, tag: string) {
		const dir = folder(place);
		for (const name of await readdir(dir).catch(() => [])) {
			const copy = name.endsWith('.json') ? await readCopy(join(dir, name)) : null;
			if (!copy?.before.length || copy.before.includes(tag)) continue;
			await replace(dir, name, JSON.stringify({ ...copy, before: [] })).catch(() => undefined);
		}
	}

	return { keep, read, open, saved };
}

export type PresentCopies = ReturnType<typeof createPresentCopies>;
