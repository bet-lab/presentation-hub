/**
 * 발표 사본. 저장이 끝나지 않은 덱으로 발표할 때, 누른 순간의 덱을 콘텐츠 리포가 아니라 허브의 데이터 폴더에 적어 둔다.
 * 한 번 적으면 바뀌지 않는다. 주소에 사본의 이름이 있는 발표 화면과 발표자 보기, 두 카드, 전체 보기는 언제나 그 사본을 읽는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const NAME = /^[0-9a-f]{64}$/;
const COPY = /^[0-9a-f]{64}\.json$/;
/** 허브가 적은 이름만 치운다. 다 적은 사본은 내용의 해시이고, 적다 만 것은 UUID다. */
const FILE = /^(?:[0-9a-f]{64}\.json|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp)$/;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** 그 자리에 읽을 파일이나 폴더가 없는 오류다. 끊긴 링크도 그렇다. 있는데 읽지 못한 것은 던진다. */
const absent = (error: unknown) => {
	if (error instanceof Error && 'code' in error && ['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP'].includes(String(error.code))) return null;
	throw error;
};
/** 마지막으로 연 지 7일이 지났는지다. 파일이 없으면 null이다. */
const expired = async (file: string) => {
	const info = await stat(file).catch(absent);
	return info && Date.now() - info.mtimeMs > KEEP_MS;
};
/** 사본에 든 덱의 글과 id다. 덱으로 읽을 수 없으면 null이다. */
function deckIn(body: string): { id: string; text: string } | null {
	try {
		const { text }: Copy = JSON.parse(body);
		const { id }: { id: string } = JSON.parse(text);
		return { id, text };
	} catch {
		return null;
	}
}

/** 덱 하나. workspace가 없으면 라이브다. */
type Place = { id: string; workspace?: string };
/**
 * originals는 적을 때 내용 폴더에 아직 등록되지 않은 매체의 해시다. 저장하면 재생용 영상과 포스터가 생기지만, 이 발표의 화면들은 끝까지
 * 원본을 쓴다. 저장 앞뒤에 연 화면이 서로 다른 파일을 고르면 판이 어긋나 이어지지 않는다.
 */
type Copy = { text: string; originals: string[] };
type Options = {
	dataDir: string;
	contentRoot: string;
	/** 콘텐츠나 허브의 파일이 있는 곳으로 이어지지 않는 폴더인지 확인하고, 없으면 만든다. */
	folder(path: string): Promise<string>;
	/** 다시 열 수 있는 라이브 발표가 늘었다. */
	changed?(): void;
};

export function createPresentCopies({ dataDir, contentRoot, folder, changed }: Options) {
	/** 다시 열 수 있는 라이브 발표가 늘 때마다 커진다. 값이 그대로면 앞서 센 뒤에 새로 연 발표가 없다. */
	let opened = 0;
	function added({ workspace }: Place) {
		if (workspace !== undefined) return;
		opened++;
		changed?.();
	}
	const root = join(dataDir, 'presents');
	/** 데이터 폴더를 함께 쓰는 다른 허브나 같은 이름의 다른 덱과 섞이지 않게 한다. */
	const home = ({ id, workspace }: Place) => join(root, hash(JSON.stringify([contentRoot, workspace ?? null, id])));

	/** 지워진 덱의 폴더까지 함께 본다. 허브가 적은 파일만 지우고, 지우지 못한 것은 다음에 다시 본다. */
	async function sweep() {
		for (const deck of await readdir(root, { withFileTypes: true })) {
			if (!deck.isDirectory() || !NAME.test(deck.name)) continue;
			for (const name of await readdir(join(root, deck.name))) {
				const file = join(root, deck.name, name);
				const info = FILE.test(name) ? await lstat(file).catch(() => null) : null;
				if (info?.isFile() && Date.now() - info.mtimeMs > KEEP_MS) await rm(file, { force: true }).catch(() => undefined);
			}
		}
	}

	/** 사본의 이름을 돌려준다. 이름은 내용의 해시라 같은 내용을 다시 적으면 같은 이름이다. */
	async function keep(place: Place, copy: Copy): Promise<string> {
		const dir = await folder(home(place));
		const body = JSON.stringify(copy);
		const name = hash(body);
		const temp = join(dir, randomUUID() + '.tmp');
		await writeFile(temp, body, { mode: 0o600 });
		await rename(temp, join(dir, name + '.json'));
		added(place);
		await sweep().catch(() => undefined);
		return name;
	}

	/** 주소에 적힌 이름의 사본. 이름이 없거나 사본이 지워졌으면 undefined다. 읽지 못한 사본을 다른 덱으로 바꿔 보이지 않고 던진다. */
	async function read(place: Place, name: string | null): Promise<({ name: string } & Copy) | undefined> {
		if (name === null || !NAME.test(name)) return undefined;
		const file = join(home(place), name + '.json');
		const body = await readFile(file, 'utf8').catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
			throw error;
		});
		if (body === null) return undefined;
		if (hash(body) !== name) throw new Error('발표 사본의 내용이 이름과 다르다: ' + file);
		const late = await expired(file).catch(() => null);
		const now = new Date();
		await utimes(file, now, now).catch(() => undefined);
		if (late) added(place);
		const { text, originals }: Copy = JSON.parse(body);
		return { name, text, originals };
	}

	/**
	 * 다시 열 수 있는 라이브 발표의 덱이다. 읽기만 하고 아무것도 지우지 않는다. 사본에는 어느 덱인지 따로 적지 않으므로 덱의 id로 폴더의 이름을
	 * 다시 지어 맞춰 본다. 작업 공간의 발표는 그곳의 장면으로 그리므로 넣지 않는다. 마지막으로 연 지 7일이 지난 사본과, 이름이나 내용이 틀려
	 * 발표로 열 수 없는 사본도 넣지 않는다. 읽지 못해 무엇을 쓰는지 알 수 없는 사본이 있으면 던진다.
	 */
	async function decks(): Promise<{ path: string; bytes: Uint8Array }[]> {
		const found: { path: string; bytes: Uint8Array }[] = [];
		for (const dir of await readdir(root).catch(absent) ?? []) {
			if (!NAME.test(dir)) continue;
			for (const file of await readdir(join(root, dir)).catch(absent) ?? []) {
				const path = join(root, dir, file);
				if (!COPY.test(file) || await expired(path) !== false) continue;
				const body = await readFile(path, 'utf8').catch(absent);
				const deck = body !== null && hash(body) + '.json' === file ? deckIn(body) : null;
				if (deck && home({ id: deck.id }) === join(root, dir)) {
					found.push({ path: 'decks/' + deck.id + '/deck.json', bytes: new TextEncoder().encode(deck.text) });
				}
			}
		}
		return found;
	}

	return { keep, read, decks, opened: () => opened };
}

export type PresentCopies = ReturnType<typeof createPresentCopies>;
