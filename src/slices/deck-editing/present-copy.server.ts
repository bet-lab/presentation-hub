/**
 * 발표 사본. 저장이 끝나지 않은 덱으로 발표할 때, 누른 순간의 덱을 콘텐츠 리포가 아니라 허브의 데이터 폴더에 적어 둔다.
 * 한 번 적으면 바뀌지 않는다. 주소에 사본의 이름이 있는 발표 화면과 발표자 보기, 두 카드, 전체 보기는 언제나 그 사본을 읽는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { statSync, utimesSync, type Stats } from 'node:fs';
import { lstat, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openDeckText } from './deck.wire.ts';

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** 허브가 받는 가장 큰 덱(512 KiB)을 들여 써도 40 MiB를 넘지 않는다. 이보다 큰 파일은 허브가 적은 사본이 아니다. */
const MAX_BYTES = 64 * 1024 * 1024;
const NAME = /^[0-9a-f]{64}$/;
const COPY = /^[0-9a-f]{64}\.json$/;
/** 허브가 적은 이름만 치운다. 다 적은 사본은 내용의 해시이고, 적다 만 것은 UUID다. */
const FILE = /^(?:[0-9a-f]{64}\.json|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp)$/;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** 발표로도 열 수 없는 자리의 오류다. 파일이 없거나 링크가 갈 곳이 없거나 읽을 권한이 없다. 잠깐 읽지 못한 것일 수 있는 오류는 던진다. */
const absent = (error: unknown) => {
	if (error instanceof Error && 'code' in error && ['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP', 'ENAMETOOLONG', 'EACCES', 'EPERM'].includes(String(error.code))) return null;
	throw error;
};
/** 없는 파일은 null이다. 있는데 읽지 못한 오류는 모두 던진다. */
const missing = (error: unknown) => {
	if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
	throw error;
};
/**
 * 폴더에 든 이름이다. 없거나 들어갈 수 없는 폴더의 사본은 열리지 않으므로 빈 목록이다. 들어갈 수는 있는데 이름을 읽지 못하면 던진다. 발표는 언제나
 * 소문자 이름으로 열고, 대소문자를 가리지 않는 파일 시스템에서는 목록의 이름이 달라도 그 파일이 열린다. 그래서 소문자로 맞춘다.
 */
const namesIn = async (dir: string) => await stat(dir + '/.').catch(absent) ? (await readdir(dir)).map((name) => name.toLowerCase()) : [];
/**
 * 보통 파일의 크기와, 마지막으로 연 뒤로 지난 시간이다. 지금은 파일을 보기 전에 잰다. 본 뒤에 재면, 그 사이에 다시 연 사본의 앞선 때를 나중의
 * 시각과 견주어 지난 것으로 잘못 본다.
 */
async function aged(look: () => Promise<Stats | null>) {
	const now = Date.now();
	const info = await look();
	return info?.isFile() ? { size: info.size, age: now - info.mtimeMs } : null;
}
/** 발표로 열 수 있는 사본인지 본다. 보통 파일이고, 허브가 적을 수 있는 크기이고, 기한이 지나지 않아야 한다. 파이프는 읽으면 끝나지 않는다. */
async function openable(file: string, unread: (error: unknown) => null) {
	const found = await aged(() => stat(file).catch(unread));
	return found !== null && found.size <= MAX_BYTES && found.age <= KEEP_MS;
}
/**
 * 연 때를 적는다. 그 사이에 기한이 지났으면 적지 않고 false다. 보고 적는 동안 다른 일이 끼지 못하게 동기로 한다. 그래서 한 번 지난 사본은 다시
 * 살아나지 않고, decks가 뺀 사본은 그 뒤에도 열리지 않는다. 적지 못하면 발표는 열되 기한은 늘지 않는다. 남은 기한이 지나면 열리지도 세지도 않는다.
 */
function renew(file: string) {
	const now = new Date();
	const info = statSync(file, { throwIfNoEntry: false });
	if (!info || now.getTime() - info.mtimeMs > KEEP_MS) return false;
	try {
		utimesSync(file, now, now);
	} catch { /* 데이터 폴더에 쓸 수 없다. */ }
	return true;
}
/** 사본에 든 덱의 id와 글이다. 발표할 때와 같은 판독기가 장면과 상관없이 거절하면 null이다. 같은 칸을 두 번 적은 글은 발표처럼 뒤의 것만 남긴다. */
function deckIn(body: string): { id: string; text: string } | null {
	try {
		const { text }: Copy = JSON.parse(body);
		const deck: { id: string } = JSON.parse(text);
		return openDeckText({ id: deck.id, text }, { scenes: [] }).ok ? { id: deck.id, text: JSON.stringify(deck) } : null;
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
/** 파일에 적는 꼴이다. id는 사본마다 다르고 contentRoot는 사본을 적은 콘텐츠의 자리다. 이것을 적지 않던 앞 판의 사본에는 둘 다 없다. */
type Kept = Copy & { id?: string; contentRoot?: string };
type Options = {
	dataDir: string;
	contentRoot: string;
	/** 콘텐츠나 허브의 파일이 있는 곳으로 이어지지 않는 폴더인지 확인하고, 없으면 만든다. */
	folder(path: string): Promise<string>;
	/** 라이브 발표의 사본을 적었다. */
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
	/** 하던 일이 끝나면 멈춘다. 멈춘 동안에는 decks의 답이 늘지 않는다. 사본을 적는 일은 resume을 부를 때까지 기다린다. */
	const pause = () => new Promise<void>((paused) => {
		void inTurn(() => new Promise<void>((done) => {
			release = done;
			paused();
		}));
	});
	const resume = () => { release(); };
	const root = join(dataDir, 'presents');
	/** 데이터 폴더를 함께 쓰는 다른 허브나 같은 이름의 다른 덱과 섞이지 않게 한다. */
	const home = ({ id, workspace }: Place) => join(root, hash(JSON.stringify([contentRoot, workspace ?? null, id])));

	/** 이 콘텐츠에서 적은 사본인지 본다. 읽지 못했거나 알 수 없으면 아니라고 본다. */
	async function own(file: string) {
		try {
			const kept: Kept = JSON.parse(await readFile(file, 'utf8'));
			return kept.contentRoot === contentRoot;
		} catch {
			return false;
		}
	}
	/**
	 * 지워진 덱의 폴더까지 함께 본다. 허브가 적은 파일만 지우고, 지우지 못한 것은 다음에 다시 본다. 데이터 폴더를 함께 쓰는 다른 콘텐츠의 사본은 그
	 * 콘텐츠의 허브만 치운다. 그 허브가 지금 여는 중인지 여기서는 알 수 없다. 이 콘텐츠의 사본은 이 프로세스만 열므로, 여기서 지난 것으로 본 뒤에는
	 * renew가 거절한다. 적다 만 파일은 어느 콘텐츠의 것이든 열리지 않으므로 함께 지운다.
	 */
	async function sweep() {
		for (const deck of await readdir(root, { withFileTypes: true })) {
			if (!deck.isDirectory() || !NAME.test(deck.name)) continue;
			for (const name of await readdir(join(root, deck.name))) {
				const file = join(root, deck.name, name);
				const found = FILE.test(name) ? await aged(() => lstat(file).catch(() => null)) : null;
				if (!found || found.age <= KEEP_MS || found.size > MAX_BYTES) continue;
				if (name.endsWith('.tmp') || await own(file)) await rm(file, { force: true }).catch(() => undefined);
			}
		}
	}

	/**
	 * 사본의 이름을 돌려준다. 이름은 내용의 해시이고, 사본마다 다른 id를 함께 적으므로 같은 덱을 다시 적어도 이름이 다르다. 앞 판의 허브는 데이터
	 * 폴더를 함께 쓰는 남의 사본도 치운다. 그 허브가 지난 사본을 지우는 사이에 그 자리에 새 사본이 놓이지 않게 한다.
	 */
	async function keep(place: Place, copy: Copy): Promise<string> {
		const kept: Kept = { ...copy, id: randomUUID(), contentRoot };
		const body = JSON.stringify(kept);
		const name = hash(body);
		return inTurn(async () => {
			const dir = await folder(home(place));
			const temp = join(dir, randomUUID() + '.tmp');
			await writeFile(temp, body, { mode: 0o600 });
			await rename(temp, join(dir, name + '.json'));
			if (place.workspace === undefined) changed?.();
			await sweep().catch(() => undefined);
			return name;
		});
	}

	/**
	 * 주소에 적힌 이름의 사본. 이름이 없거나, 사본이 지워졌거나, 마지막으로 연 지 7일이 지났거나, 허브가 적은 파일이 아니면 undefined다. 기한이 지난
	 * 사본은 치우기 전이라도 열지 않는다. decks가 세지 않아 그 장면이 지워졌을 수 있다. 읽지 못한 사본을 다른 덱으로 바꿔 보이지 않고 던진다.
	 */
	async function read(place: Place, name: string | null): Promise<({ name: string } & Copy) | undefined> {
		if (name === null || !NAME.test(name)) return undefined;
		const file = join(home(place), name + '.json');
		if (!await openable(file, missing)) return undefined;
		const body = await readFile(file, 'utf8').catch(missing);
		if (body === null) return undefined;
		if (hash(body) !== name) throw new Error('발표 사본의 내용이 이름과 다르다: ' + file);
		if (!renew(file)) return undefined;
		const { text, originals }: Copy = JSON.parse(body);
		return { name, text, originals };
	}

	/**
	 * 다시 열 수 있는 라이브 발표의 덱이다. 읽기만 하고 아무것도 지우지 않는다. 사본에는 어느 덱인지 따로 적지 않으므로 덱의 id로 폴더의 이름을
	 * 다시 지어 맞춰 본다. 작업 공간의 발표는 그곳의 장면으로 그리므로 넣지 않는다. 그 밖에 빼는 것은 read로 열 수 없는 사본뿐이다. 기한이 지났거나,
	 * 허브가 적은 파일이 아니거나, 이름이나 내용이 틀렸거나, 읽을 권한이 없는 것이다. 다른 까닭으로 읽지 못해 열리는지 알 수 없으면 던진다.
	 */
	async function decks(): Promise<{ path: string; bytes: Uint8Array }[]> {
		const found: { path: string; bytes: Uint8Array }[] = [];
		for (const dir of await namesIn(root)) {
			if (!NAME.test(dir)) continue;
			for (const file of await namesIn(join(root, dir))) {
				const path = join(root, dir, file);
				if (!COPY.test(file) || !await openable(path, absent)) continue;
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
