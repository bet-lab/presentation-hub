/**
 * 콘텐츠의 Git 원격을 매체 저장소로 쓴다. 매체 하나가 브랜치도 태그도 아닌 ref 하나이고, 그 ref가 바이트의 blob을 바로 가리킨다.
 * 그래서 이력이 없고 복제할 때 따라오지 않는다. 나르는 동안의 Git 객체는 임시 폴더에만 두어 콘텐츠 저장소를 늘리지 않는다.
 */
import { createHash, type Hash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { openGitRemote } from '../../platform/git-remote.server.ts';
import { gitStream, gitText } from '../../platform/git.server.ts';
import {
	checkedBytes, MEDIA_FILE_LIMIT, MediaNotUploaded, MediaStoreUnavailable, MediaTooLarge, storeHash, storeObject, type MediaObjectJson, type MediaStore
} from './store.server.ts';

const PREFIX = 'refs/hub/media/';
// 끊기면 묶음 하나만 다시 나른다. 작게 나눌수록 GitHub가 권하는 분당 push 수에 가까워진다.
const BATCH_BYTES = 64 * 1024 * 1024;
const BATCH_COUNT = 200;
const RECHECK_MS = 24 * 60 * 60 * 1000;

/** 이 서버가 확인한 원격의 자리와 매체, 그때의 시각이다. 저장소를 회차마다 새로 열어도 이어서 쓴다. 원격의 주소가 바뀌면 다시 확인한다. */
export type LandedMedia = Map<string, number>;
type Options = { landed?: LandedMedia; signal?: AbortSignal };
/** 원격이 알려 준 매체의 sha256과 그 blob의 Git 이름이다. */
type Listing = ReadonlyMap<string, string>;

/** 한 번에 나를 만큼씩 나눈다. 큰 파일 하나는 혼자 한 묶음이다. */
export function* batches(objects: readonly MediaObjectJson[]): Generator<MediaObjectJson[]> {
	let batch: MediaObjectJson[] = [];
	let bytes = 0;
	for (const object of objects) {
		if (batch.length && (batch.length >= BATCH_COUNT || bytes + object.size > BATCH_BYTES)) {
			yield batch;
			batch = [];
			bytes = 0;
		}
		batch.push(object);
		bytes += object.size;
	}
	if (batch.length) yield batch;
}

const total = (batch: readonly MediaObjectJson[]) => batch.reduce((bytes, { size }) => bytes + size, 0);

/** root는 원격 이름이 등록된 콘텐츠 저장소다. 주소와 인증은 커밋을 주고받을 때와 같다. */
export async function openGitMediaStore(root: string, name: string, { landed = new Map(), signal }: Options = {}) {
	const git = await openGitRemote(root, name);
	const format = await gitText(root, ['rev-parse', '--show-object-format']);
	const oid = format === 'sha256' ? /^[0-9a-f]{64}$/ : /^[0-9a-f]{40}$/;

	const known = (hash: string) => git.place + ' ' + hash;
	const remember = (hash: string) => landed.set(known(hash), Date.now());

	/** 이 바이트를 Git이 부르는 이름이다. 원격의 ref가 같은 이름을 가리키면 다시 내려받지 않아도 같은 바이트다. */
	const naming = ({ size }: MediaObjectJson) => createHash(format).update('blob ' + size + '\0');

	/** 매체로 읽을 수 없는 이름은 건너뛴다. 목록이 잘렸거나 객체 이름이 이 저장소와 다른 꼴이면 믿지 않는다. */
	async function advertised(): Promise<Listing> {
		const lines = (await git.refs(PREFIX, signal).catch((cause: unknown) => { throw MediaStoreUnavailable.from(cause); })).split('\n');
		if (lines.pop() !== '') throw new MediaStoreUnavailable();
		const listing = new Map<string, string>();
		for (const line of lines) {
			const [target, ref = ''] = line.split('\t');
			const hash = ref.startsWith(PREFIX) ? ref.slice(PREFIX.length) : '';
			if (!/^[0-9a-f]{64}$/.test(hash)) continue;
			if (!oid.test(target)) throw new Error('원격의 매체 목록을 확인할 수 없습니다.');
			listing.set(hash, target);
		}
		return listing;
	}

	/** 보낼 파일과 주고받는 객체를 둘 폴더를 만들고, 끝나면 어느 갈래에서도 지운다. */
	async function scratch() {
		const dir = await mkdtemp(join(await realpath(tmpdir()), 'hub-media-'));
		const close = () => rm(dir, { recursive: true, force: true });
		try {
			const objects = join(dir, 'objects');
			await mkdir(objects);
			return { dir, objects, close };
		} catch (error) {
			await close();
			throw error;
		}
	}

	/** 객체의 바이트를 지나가며 Git 이름도 함께 잰다. */
	async function* named(bytes: AsyncIterable<Uint8Array>, hash: Hash) {
		for await (const chunk of bytes) {
			hash.update(chunk);
			yield chunk;
		}
	}

	/** 한 묶음을 한 연결로 올린다. 답을 잃었거나 다른 허브가 먼저 올렸을 수 있으므로 실패하면 목록으로 다시 확인한다. */
	async function push(batch: readonly MediaObjectJson[], from: Pick<MediaStore, 'get'>) {
		const { dir, objects, close } = await scratch();
		try {
			const names: string[] = [];
			const paths = batch.map(({ sha256 }) => join(dir, sha256));
			for (const [i, object] of batch.entries()) {
				const hash = naming(object);
				await pipeline(named(from.get(object), hash), createWriteStream(paths[i], { flags: 'wx', mode: 0o600 }));
				names.push(hash.digest('hex'));
			}
			const written = await gitText(root, [
				'-c', 'core.compression=1', '-c', 'core.bigFileThreshold=1m', 'hash-object', '-w', '--no-filters', '--stdin-paths'
			], { input: paths.join('\n') + '\n', objects });
			if (written !== names.join('\n')) throw new Error('보내는 사이에 매체가 바뀌었습니다.');
			const items = batch.map(({ sha256 }, i) => ({ oid: names[i], ref: PREFIX + sha256 }));
			try {
				await git.pushApart(items, { objects, bytes: total(batch), signal });
			} catch (cause) {
				const now = await advertised();
				if (batch.some(({ sha256 }, i) => now.get(sha256) !== names[i])) throw new Error('원격이 매체를 받지 않았습니다. 이 저장소에 쓸 수 있는 계정인지 확인하세요.', { cause });
			}
			for (const { sha256 } of batch) remember(sha256);
		} finally {
			await close();
		}
	}

	/** 이미 있는 것은 Git 이름만 대조하고 없는 것만 올린다. from이 주는 바이트는 해시·크기·형식을 확인한 것이어야 한다. */
	async function send(objects: readonly MediaObjectJson[], from: Pick<MediaStore, 'get'>): Promise<void> {
		const plan = objects.map(storeObject);
		const large = plan.filter(({ size }) => size > MEDIA_FILE_LIMIT);
		if (large.length) throw MediaTooLarge.of(large.map(({ sha256 }) => sha256));
		const listing = await advertised();
		const missing: MediaObjectJson[] = [];
		for (const object of plan) {
			const name = listing.get(object.sha256);
			if (!name) {
				missing.push(object);
				continue;
			}
			const hash = naming(object);
			for await (const chunk of from.get(object)) hash.update(chunk);
			if (hash.digest('hex') !== name) throw new Error(`원격의 매체가 기기의 것과 다릅니다. ${object.sha256}`);
			remember(object.sha256);
		}
		for (const batch of batches(missing)) await push(batch, from);
	}

	/** 있는 것을 먼저 모두 받아 놓고, 빠진 것이 있으면 마지막에 알린다. 받은 바이트는 to가 메타와 대조한 뒤에 놓는다. */
	async function receive(objects: readonly MediaObjectJson[], to: Pick<MediaStore, 'put'>): Promise<void> {
		const plan = objects.map(storeObject);
		const listing = await advertised();
		for (const batch of batches(plan.filter(({ sha256 }) => listing.has(sha256)))) {
			const { objects: place, close } = await scratch();
			try {
				const names = batch.map(({ sha256 }) => listing.get(sha256) ?? '');
				await git.fetchApart([...new Set(names)], { objects: place, bytes: total(batch), signal })
					.catch((cause: unknown) => { throw MediaStoreUnavailable.from(cause); });
				for (const [i, object] of batch.entries()) {
					await to.put(object, gitStream(root, ['cat-file', 'blob', names[i]], place));
					remember(object.sha256);
				}
			} finally {
				await close();
			}
		}
		const missing = plan.filter(({ sha256 }) => !listing.has(sha256));
		if (missing.length) throw MediaNotUploaded.of(missing.map(({ sha256 }) => sha256));
	}

	/** 하나만 읽는다. 여러 개를 옮길 때는 receive를 쓴다. */
	async function* read(object: MediaObjectJson): AsyncGenerator<Uint8Array> {
		const name = (await advertised()).get(object.sha256);
		if (!name) throw MediaNotUploaded.of([object.sha256]);
		const { objects, close } = await scratch();
		try {
			await git.fetchApart([name], { objects, bytes: object.size, signal }).catch((cause: unknown) => { throw MediaStoreUnavailable.from(cause); });
			yield* checkedBytes(object, gitStream(root, ['cat-file', 'blob', name], objects));
		} finally {
			await close();
		}
	}

	/** 본 뒤로 바뀌지 않은 것만 지운다. 지운 ref를 가리키던 바이트의 용량을 원격이 언제 돌려주는지는 원격이 정한다. */
	async function remove(hashes: readonly string[]): Promise<number> {
		const listing = await advertised();
		const items = [...new Set(hashes)].flatMap((raw) => {
			const { hex } = storeHash(raw);
			const name = listing.get(hex);
			return name ? [{ oid: name, ref: PREFIX + hex }] : [];
		});
		for (let at = 0; at < items.length; at += BATCH_COUNT) await git.deleteAll(items.slice(at, at + BATCH_COUNT));
		for (const hash of hashes) landed.delete(known(hash));
		return items.length;
	}

	/** 하루 안에 원격에서 확인한 것을 뺀다. 없는 것이 하나도 없으면 회차가 원격에 다시 묻지 않는다. */
	async function unchecked(plan: readonly MediaObjectJson[]): Promise<MediaObjectJson[]> {
		const now = Date.now();
		return plan.filter(({ sha256 }) => {
			const at = landed.get(known(sha256));
			return at === undefined || now < at || now - at >= RECHECK_MS;
		});
	}

	const store: MediaStore = {
		has: async (raw) => {
			const { hex } = storeHash(raw);
			return (await advertised()).has(hex);
		},
		get: (raw) => read(storeObject(raw)),
		put: async (raw, bytes) => {
			const object = storeObject(raw);
			await send([object], { get: () => checkedBytes(object, bytes) });
		},
		list: async () => [...(await advertised()).keys()].sort()
	};
	return { ...store, limit: MEDIA_FILE_LIMIT, send, receive, remove, unchecked };
}
