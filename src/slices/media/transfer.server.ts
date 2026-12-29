/** 등록한 매체의 전송·복원은 저장소에서 실제 바이트를 확인한 뒤에만 끝난다. */
import {
	checkedBytes, consume, InvalidMediaBytes, MediaStoreUnavailable, MediaTooLarge, storeObject, type MediaObjectJson, type MediaStore
} from './store.server.ts';

/**
 * 저장소의 연산은 넷 그대로다. 앞서 확인한 매체를 아는 저장소는 이번 계획에서 아직 볼 것만 골라 준다. 연결 한 번에 여러 매체를
 * 나르는 저장소는 send와 receive로 묶어 나르고, 올린 것이 보낸 바이트와 같은지도 send가 확인한다.
 */
type Store = MediaStore & {
	unchecked?(plan: readonly MediaObjectJson[]): Promise<MediaObjectJson[]>;
	send?(objects: readonly MediaObjectJson[], from: MediaStore): Promise<void>;
	receive?(objects: readonly MediaObjectJson[], to: MediaStore): Promise<void>;
	/** 받을 수 있는 파일 하나의 크기다. 없으면 한도가 없다. */
	limit?: number;
};
type Stores = { device: Store; remote: Store };

/** 일부를 넣기 전에 목록 전체를 확정한다. 같은 포스터 등 여러 번 가리키는 바이트는 한 번만 보낸다. */
function unique(objects: readonly MediaObjectJson[]): MediaObjectJson[] {
	const plan = new Map<string, MediaObjectJson>();
	for (const raw of objects) {
		const object = storeObject(raw);
		const previous = plan.get(object.sha256);
		if (previous && (previous.size !== object.size || previous.type !== object.type)) {
			throw new Error(`같은 매체의 메타가 다릅니다. ${object.sha256}`);
		}
		plan.set(object.sha256, object);
	}
	return [...plan.values()];
}

/** 목록에 없는 파일이나 같은 크기로 바꿔치기한 파일도 커밋의 메타 기준으로 직접 읽어 확인한다. */
export async function verifyMedia(objects: readonly MediaObjectJson[], store: MediaStore): Promise<void> {
	for (const object of unique(objects)) await consume(checkedBytes(object, store.get(object)));
}

/** 기기에 없는 매체만 보관한 판에서 꺼낸다. 있던 파일과 새로 놓은 파일을 모두 검증하고 실패한 해시만 돌려준다. */
export async function restoreMedia(
	files: readonly { object: MediaObjectJson; bytes: ReadableStream<Uint8Array> | null }[], device: MediaStore
): Promise<{ sha256: string } | void> {
	const plan = files.map(({ object, bytes }) => ({ object: storeObject(object), bytes }));
	for (const { object, bytes } of plan) {
		const { sha256 } = object;
		try {
			if (await device.has(sha256)) continue;
			if (!bytes) return { sha256 };
			await device.put(object, bytes);
		} catch (error) {
			if (!(error instanceof InvalidMediaBytes)) throw error;
			return { sha256 };
		}
	}
	for (const { object } of plan) {
		try {
			await verifyMedia([object], device);
		} catch (error) {
			if (!(error instanceof InvalidMediaBytes)) throw error;
			return { sha256: object.sha256 };
		}
	}
}

/**
 * 중단 뒤 다시 호출하면 온전히 놓인 파일을 건너뛴다. 마지막에는 건너뛴 것까지 목적지에서 다시 검증한다.
 * 이 서버가 이미 끝까지 읽었고 그 뒤로 바뀌지 않은 파일은 읽지 않는다. 옮기는 데 몇 분이 걸릴 수 있으므로 끝에서 한 번 더 그대로인지 본다.
 */
async function transfer(objects: readonly MediaObjectJson[], from: Store, to: Store): Promise<void> {
	const all = unique(objects);
	const plan = to.unchecked ? await to.unchecked(all) : all;
	if (to.send) {
		if (plan.length) await to.send(plan, from);
		return;
	}
	const missing: MediaObjectJson[] = [];
	for (const object of plan) {
		if (await to.has(object.sha256)) continue;
		if (from.receive) missing.push(object);
		else await to.put(object, from.get(object));
	}
	if (from.receive && missing.length) await from.receive(missing, to);
	await verifyMedia(plan, to);
	if (!to.unchecked || !plan.length) return;
	const pending = new Set(plan);
	await verifyMedia(await to.unchecked(all.filter((object) => !pending.has(object))), to);
}

/** 고정한 원격 커밋을 반영하기 전에 호출한다. */
export function downloadMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	return transfer(objects, remote, device);
}

/** 끝까지 읽어 메타와 대조했을 때 없거나 어긋나는 것의 해시다. 앞서 읽은 뒤로 바뀌지 않은 파일은 다시 읽지 않는다. */
export async function brokenMedia(objects: readonly MediaObjectJson[], store: Store): Promise<ReadonlySet<string>> {
	const all = unique(objects);
	const broken = new Set<string>();
	for (const object of store.unchecked ? await store.unchecked(all) : all) {
		try {
			await consume(checkedBytes(object, store.get(object)));
		} catch (error) {
			if (error instanceof MediaStoreUnavailable) throw error;
			broken.add(object.sha256);
		}
	}
	return broken;
}

/**
 * 올리기와 실험 공유 때 같은 커밋을 push하기 전에 호출한다. 보낼 수 없는 것이 섞여 있어도 나머지는 보낸 뒤에 알린다. 다른 허브가 그
 * 나머지를 기다리고 있을 수 있다. 너무 큰 것은 마지막에 알리므로, MediaTooLarge면 그 밖의 것은 모두 저장소에 있다.
 */
export async function uploadMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	const all = unique(objects);
	const large = all.filter(({ size }) => size > (remote.limit ?? Infinity));
	const fits = all.filter((object) => !large.includes(object));
	try {
		await transfer(fits, device, remote);
	} catch (error) {
		if (error instanceof MediaStoreUnavailable) throw error;
		const broken = await brokenMedia(fits, device);
		const sound = fits.filter(({ sha256 }) => !broken.has(sha256));
		// 기기의 파일이 모두 온전하면 저장소가 거절한 것이다. 다시 보내도 같다.
		if (!broken.size || !sound.length) throw error;
		await transfer(sound, device, remote);
		throw new Error(`이 기기의 파일이 없거나 기록과 다른 매체가 있습니다. ${[...broken].join(', ')}`, { cause: error });
	}
	if (large.length) throw MediaTooLarge.of(large.map(({ sha256 }) => sha256));
}

/**
 * 목록 가운데 이 기기가 가졌고 저장소가 받는 크기인 것만 올린다. 나머지는 알리지 않고 건너뛴다. 가진 파일이 기록과 다르면
 * uploadMedia처럼 나머지를 보낸 뒤 알린다.
 */
export async function offerMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	const fits = unique(objects).filter(({ size }) => size <= (remote.limit ?? Infinity));
	const held: MediaObjectJson[] = [];
	for (const object of remote.unchecked ? await remote.unchecked(fits) : fits) {
		if (await device.has(object.sha256)) held.push(object);
	}
	await uploadMedia(held, { device, remote });
}
