import { checkedBytes, consume, storeObject, type MediaObjectJson, type MediaStore } from './store.server.ts';

type Stores = { device: MediaStore; remote: MediaStore };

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

/** 중단 뒤 다시 호출하면 온전히 놓인 파일을 건너뛴다. 마지막에는 건너뛴 것까지 목적지에서 다시 검증한다. */
async function transfer(objects: readonly MediaObjectJson[], from: MediaStore, to: MediaStore): Promise<void> {
	const plan = unique(objects);
	for (const object of plan) {
		if (!await to.has(object.sha256)) await to.put(object, from.get(object));
	}
	await verifyMedia(plan, to);
}

/** 고정한 원격 커밋을 반영하기 전에 호출한다. */
export function downloadMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	return transfer(objects, remote, device);
}

/** 올리기와 실험 공유 때 같은 커밋을 push하기 전에 호출한다. */
export function uploadMedia(objects: readonly MediaObjectJson[], { device, remote }: Stores): Promise<void> {
	return transfer(objects, device, remote);
}
