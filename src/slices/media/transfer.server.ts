import { checkedBytes, consume, storeObject, type MediaObjectJson, type MediaStore } from './store.server.ts';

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

/** 올리기와 실험 공유 때 같은 커밋을 push하기 전에 호출한다. */
export function uploadMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	return transfer(objects, device, remote);
}

/** 목록 가운데 이 기기가 가졌고 저장소가 받는 크기인 것만 올린다. 나머지는 알리지 않고 건너뛴다. */
export async function offerMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	const held: MediaObjectJson[] = [];
	for (const object of unique(objects)) {
		if (object.size <= (remote.limit ?? Infinity) && await device.has(object.sha256)) held.push(object);
	}
	await transfer(held, device, remote);
}
