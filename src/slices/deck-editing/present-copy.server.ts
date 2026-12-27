/**
 * 발표 사본. 저장이 끝나지 않은 덱으로 발표할 때, 누른 순간의 덱을 콘텐츠 리포가 아니라 허브의 데이터 폴더에 적어 둔다.
 * 한 번 적으면 바뀌지 않는다. 주소에 사본의 이름이 있는 발표 화면과 발표자 보기, 두 카드, 전체 보기는 언제나 그 사본을 읽는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readDeckShape } from './deck.wire.ts';

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** 기한이 이만큼도 남지 않은 사본은 차례를 기다려 다시 연다. */
const NEAR_MS = 60 * 60 * 1000;
const NAME = /^[0-9a-f]{64}$/;
const COPY = /^[0-9a-f]{64}\.json$/;
/** 허브가 적은 이름만 치운다. 다 적은 사본은 내용의 해시이고, 적다 만 것은 UUID다. */
const FILE = /^(?:[0-9a-f]{64}\.json|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp)$/;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** 발표로도 열 수 없는 자리의 오류다. 파일이 없거나 링크가 끊겼거나 읽을 권한이 없다. 잠깐 읽지 못한 것일 수 있는 오류는 던진다. */
const absent = (error: unknown) => {
	if (error instanceof Error && 'code' in error && ['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(String(error.code))) return null;
	throw error;
};
/** 마지막으로 연 뒤로 지난 시간이다. 파일이 없으면 null이다. */
const age = async (file: string) => {
	const info = await stat(file).catch(absent);
	return info && Date.now() - info.mtimeMs;
};
/** 사본에 든 덱의 id와 글이다. 발표할 때와 같은 판독기가 덱으로 읽지 못하면 null이다. 같은 칸을 두 번 적은 글은 발표처럼 뒤의 것만 남긴다. */
function deckIn(body: string): { id: string; text: string } | null {
	try {
		const { text }: Copy = JSON.parse(body);
		const deck: { id: string } = JSON.parse(text);
		return readDeckShape(text, deck).ok ? { id: deck.id, text: JSON.stringify(deck) } : null;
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
	let tail: Promise<unknown> = Promise.resolve();
	/** 사본이 늘거나 지워지는 일은 하나씩 한다. */
	function inTurn<T>(work: () => Promise<T>): Promise<T> {
		const done = tail.then(work);
		tail = done.catch(() => undefined);
		return done;
	}
	let release = () => {};
	/** 하던 일이 끝나면 멈춘다. 멈춘 동안에는 decks의 답이 늘지 않는다. 새로 여는 발표는 resume을 부를 때까지 기다린다. */
	const pause = () => new Promise<void>((paused) => {
		void inTurn(() => new Promise<void>((done) => {
			release = done;
			paused();
		}));
	});
	const resume = () => { release(); };
	const added = ({ workspace }: Place) => { if (workspace === undefined) changed?.(); };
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
		const body = JSON.stringify(copy);
		const name = hash(body);
		return inTurn(async () => {
			const dir = await folder(home(place));
			const temp = join(dir, randomUUID() + '.tmp');
			await writeFile(temp, body, { mode: 0o600 });
			await rename(temp, join(dir, name + '.json'));
			added(place);
			await sweep().catch(() => undefined);
			return name;
		});
	}

	/** 주소에 적힌 이름의 사본. 이름이 없거나 사본이 지워졌으면 undefined다. 읽지 못한 사본을 다른 덱으로 바꿔 보이지 않고 던진다. */
	async function read(place: Place, name: string | null): Promise<({ name: string } & Copy) | undefined> {
		if (name === null || !NAME.test(name)) return undefined;
		const file = join(home(place), name + '.json');
		// 아직 세는 사본은 기다리지 않고 연다. 기한이 다 된 사본은 치우거나 장면을 지우는 일과 엇갈리지 않게 차례를 기다린다.
		const since = await age(file).catch(() => null);
		if (since === null || since < KEEP_MS - NEAR_MS) return open(file, name);
		const copy = await inTurn(() => open(file, name));
		if (copy) added(place);
		return copy;
	}

	/** 사본을 읽고 연 때를 적는다. */
	async function open(file: string, name: string): Promise<({ name: string } & Copy) | undefined> {
		const body = await readFile(file, 'utf8').catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
			throw error;
		});
		if (body === null) return undefined;
		if (hash(body) !== name) throw new Error('발표 사본의 내용이 이름과 다르다: ' + file);
		const now = new Date();
		await utimes(file, now, now).catch(() => undefined);
		const { text, originals }: Copy = JSON.parse(body);
		return { name, text, originals };
	}

	/**
	 * 다시 열 수 있는 라이브 발표의 덱이다. 읽기만 하고 아무것도 지우지 않는다. 사본에는 어느 덱인지 따로 적지 않으므로 덱의 id로 폴더의 이름을
	 * 다시 지어 맞춰 본다. 작업 공간의 발표는 그곳의 장면으로 그리므로 넣지 않는다. 마지막으로 연 지 7일이 지난 사본과,
	 * 이름이나 내용이 틀리거나 읽을 권한이 없어 발표로 열 수 없는 사본도 넣지 않는다. 그 밖의 까닭으로 읽지 못하면 던진다.
	 */
	async function decks(): Promise<{ path: string; bytes: Uint8Array }[]> {
		const found: { path: string; bytes: Uint8Array }[] = [];
		for (const dir of await readdir(root).catch(absent) ?? []) {
			if (!NAME.test(dir)) continue;
			for (const file of await readdir(join(root, dir)).catch(absent) ?? []) {
				const path = join(root, dir, file);
				const since = COPY.test(file) ? await age(path) : null;
				if (since === null || since > KEEP_MS) continue;
				const body = await readFile(path, 'utf8').catch(absent);
				const deck = body !== null && hash(body) + '.json' === file ? deckIn(body) : null;
				if (deck && home({ id: deck.id }) === join(root, dir)) {
					found.push({ path: 'decks/' + deck.id + '/deck.json', bytes: new TextEncoder().encode(deck.text) });
				}
			}
		}
		return found;
	}

	return { keep, read, decks, pause, resume };
}

export type PresentCopies = ReturnType<typeof createPresentCopies>;
