import { checkedBytes, storeHash, storeObject, type MediaStore } from './store.server.ts';

/** 계약·동기화 시험용. 넣는 쪽과 받는 쪽 모두 저장한 바이트를 바꿀 수 없다. */
export function createMemoryMediaStore(): MediaStore {
	const files = new Map<string, Uint8Array[]>();
	return {
		async has(sha256) {
			return files.has(storeHash(sha256).hex);
		},
		async put(raw, bytes) {
			const object = storeObject(raw);
			const chunks: Uint8Array[] = [];
			for await (const chunk of checkedBytes(object, bytes)) chunks.push(new Uint8Array(chunk));
			if (!files.has(object.sha256)) files.set(object.sha256, chunks);
		},
		get(raw) {
			const object = storeObject(raw);
			async function* read() {
				const chunks = files.get(object.sha256);
				if (!chunks) throw new Error(`매체가 없습니다. ${object.sha256}`);
				for (const chunk of chunks) yield chunk.slice();
			}
			return checkedBytes(object, read());
		},
		async list() {
			return [...files.keys()].sort();
		}
	};
}
