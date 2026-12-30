/** 참고 하나의 원본들과 파생 관계를 한 계획으로 다룬다. 작업 사본과 커밋은 호출자가 적용한다. */
import { constants, existsSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import type { EncodingJson } from './derive.server.ts';
import { isDocument } from './document.server.ts';
import { verifyExperimentMedia } from './experiment.server.ts';
import { contentMediaDir, deviceMediaDir, metaFile, objectFile, objectsDir, realExamplePath } from './homes.server.ts';
import { stageReferences, type AddMediaJson, type ReferenceMediaInput } from './ingest.server.ts';
import { mediaTypeOf } from './media-format.wire.ts';
import { holdMedia } from './open-media.server.ts';
import type { ReadCheckout } from './ports.ts';
import { openDeviceMediaStore } from './store-folder.server.ts';
import { storeHash, type MediaObjectJson } from './store.server.ts';
import { MEDIA_FILE_LIMIT } from './store.values.ts';
import { mediaTransferPlan } from './transfer-plan.server.ts';
import { verifyMedia } from './transfer.server.ts';

/** added는 입력 차례이고 files는 같은 해시를 한 번만 적은 내용 루트 기준 파일이다. */
export type PreparedReferenceMedia = {
	added: Extract<AddMediaJson, { ok: true }>['added'];
	files: { path: string; text: string }[];
};

/** 입력 경로는 받지 않는다. 서버가 커밋에 담는 원래 이름만 확인한다. */
function checkNames(items: readonly { name: string }[]) {
	if (!items.length || items.some(({ name }) => !name || name === '.' || name === '..' ||
		!name.isWellFormed() || /[/\\\p{Cc}]/u.test(name))) throw new Error('참고 매체의 파일 이름을 확인하세요.');
}

/** 준비와 검증은 쓰기 주체가 확인한 실험 안에서만 한다. */
async function checkExperiment(root: string, readCheckout: ReadCheckout) {
	const site = await readCheckout(root);
	if (!site?.branch || site.branch === 'main') throw new Error('참고 매체는 실험 작업 사본에서만 넣을 수 있습니다.');
}

/** 조립부가 넘기는 바이트와 인코딩 정책이다. 이름은 경로로 쓰지 않는다. */
type Input = { contentDir: string; hubRoot: string; inputs: readonly ReferenceMediaInput[]; encoding: EncodingJson };
/** 체크아웃의 실제 위치와 들이는 과정의 알림을 연결한다. */
type Ports = { readCheckout: ReadCheckout; report(line: string): void };

/** 원문과 파생본만 기기에 놓는다. 내용 폴더에 쓸 파일은 호출자가 같은 커밋에 묶는다. */
async function prepare(options: Input, ports: Ports, editorCommonDir?: string): Promise<PreparedReferenceMedia> {
	checkNames(options.inputs);
	const files: PreparedReferenceMedia['files'] = [];
	const result = await stageReferences(options, { ...ports, deferContent: (items) => files.push(...items) }, editorCommonDir);
	if (!result.ok) throw new Error(result.message);
	return { added: result.added, files };
}

/** 허브가 소유와 복구 상태를 확인한 쓰기 차례 전용이다. 그림·영상 외의 바이트는 거절한다. */
export function prepareEditorMedia(options: Input & { commonDir: string }, ports: Ports): Promise<PreparedReferenceMedia> {
	return prepare(options, ports, options.commonDir);
}

/**
 * 저장하기 전에 발표할 덱의 원본만 기기에 놓고, 그 덱의 hashes 가운데 내용 폴더에 아직 등록되지 않은 것을 돌려준다. 파생본을 만들거나
 * 내용 폴더에 쓸 파일을 짓지 않고, 바이트를 대조해 놓으므로 쓰기 차례 밖에서도 부른다. 저장하지 않은 원본은 어느 커밋도 가리키지 않아
 * 매체 정리가 치운다. 전에 놓아 오래된 원본도 발표를 열기 전에 치워지지 않게 먼저 표시한다.
 */
export async function keepEditorOriginals(
	contentDir: string, commonDir: string, hashes: readonly string[], inputs: readonly { hash: string; bytes: Uint8Array }[]
): Promise<string[]> {
	const originals = hashes.filter((sha256) => !existsSync(metaFile(contentDir, storeHash(sha256))));
	await holdMedia(deviceMediaDir(commonDir), originals);
	const store = await openDeviceMediaStore(contentDir, async () => ({ commonDir, branch: null }));
	for (const { hash, bytes } of inputs) {
		const type = mediaTypeOf(bytes);
		if (type === null || isDocument(type)) throw new Error('그림이나 영상이 아닙니다.');
		if (!await store.has(hash)) await store.put({ sha256: hash, size: bytes.length, type }, (async function* () { yield bytes; })());
	}
	return originals;
}

/** 허브가 함께 싣는 예제 매체의 원본이다. 해시가 맞는지는 들이는 쪽이 바이트로 확인한다. */
export async function readExampleMedia(hubRoot: string, ref: string): Promise<Uint8Array> {
	const file = await realExamplePath(hubRoot, objectFile(objectsDir(contentMediaDir('')), storeHash(ref.slice('media:'.length))));
	if (!file) throw new Error('예제의 매체 파일이 없습니다.');
	// 가져오기는 저장 차례 안에서 읽으므로, 열거나 읽다가 멈출 수 있는 특수 파일과 한도를 넘는 파일은 읽기 전에 거절한다.
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const info = await handle.stat();
		if (!info.isFile() || info.size > MEDIA_FILE_LIMIT) throw new Error('예제의 매체 파일을 확인하세요.');
		return await handle.readFile();
	} finally {
		await handle.close();
	}
}

/** 수집 CLI의 문서·그림·영상은 실험에서만 받는다. */
export async function prepareReferenceMedia(
	options: Input, ports: Ports
): Promise<PreparedReferenceMedia> {
	await checkExperiment(options.contentDir, ports.readCheckout);
	return prepare(options, ports);
}

/** 문서 메타에는 해시·크기·형식만 둔다. 예제 출처나 다른 사용자 입력은 허용하지 않는다. */
function documentText(object: MediaObjectJson): string {
	return JSON.stringify(object, null, '\t') + '\n';
}

/** 기기의 검증된 문서만 원본으로 허용한다. 그림과 영상은 hub media add의 관계·정책 검사를 그대로 받는다. */
export async function verifyReferenceMedia(root: string, plan: PreparedReferenceMedia, readCheckout: ReadCheckout): Promise<void> {
	checkNames(plan.added);
	await checkExperiment(root, readCheckout);
	const all = mediaTransferPlan(plan.files.map(({ path, text }) => ({ path, bytes: Buffer.from(text), mode: '100644' })));
	const documents = all.filter((object) => isDocument(object.type));
	const refs = new Map(documents.map((object) => ['media:' + object.sha256, object]));
	const paths = new Map(documents.map((object) => [
		`media/meta/${object.sha256.slice(0, 2)}/${object.sha256}.json`, documentText(object)
	]));
	const seen = new Set<string>();
	const visual: PreparedReferenceMedia = { added: [], files: [] };
	for (const item of plan.added) {
		const doc = refs.get(item.ref);
		if (!doc) visual.added.push(item);
		else if (item.type !== doc.type || item.size !== doc.size) throw new Error('참고 문서의 형식이나 크기가 다릅니다.');
		else seen.add(item.ref);
	}
	if (seen.size !== documents.length) throw new Error('목록에 없는 참고 문서입니다.');
	for (const file of plan.files) {
		const expected = paths.get(file.path);
		if (!expected) visual.files.push(file);
		else if (file.text !== expected) throw new Error('참고 문서 메타가 다릅니다.');
	}
	if (visual.files.length || visual.added.length) await verifyExperimentMedia(root, visual, readCheckout);
	if (documents.length) await verifyMedia(documents, await openDeviceMediaStore(root, readCheckout));
}

/** 다시 잴 때 메타를 읽는다. 링크·특수 파일·긴 입력은 열기 전후로 제한한다. */
async function documentMeta(root: string, ref: string): Promise<MediaObjectJson> {
	const hash = storeHash(ref.slice('media:'.length));
	const path = metaFile(root, hash);
	const invalid = () => new Error('참고 문서의 메타가 없거나 올바르지 않습니다.');
	if (ref !== 'media:' + hash.hex || await realpath(path) !== path) throw invalid();
	const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat();
		if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512) throw invalid();
		const buffer = Buffer.alloc(513);
		const { bytesRead } = await handle.read(buffer);
		if (bytesRead !== stat.size) throw invalid();
		const bytes = buffer.subarray(0, bytesRead);
		const [object] = mediaTransferPlan([{ path: `media/meta/${hash.head}/${hash.hex}.json`, mode: '100644', bytes }]);
		if (!isDocument(object.type) || !bytes.equals(Buffer.from(documentText(object)))) throw invalid();
		return object;
	} finally {
		await handle.close();
	}
}

/** 해시로 문서 원본을 다시 읽는다. 기기 저장소가 끝까지 검증한 바이트만 반환한다. */
export async function readReferenceDocument(root: string, ref: string, readCheckout: ReadCheckout):
	Promise<{ bytes: Uint8Array; type: string }> {
	const store = await openDeviceMediaStore(root, readCheckout);
	const object = await documentMeta(root, ref);
	const bytes = new Uint8Array(object.size);
	let offset = 0;
	for await (const chunk of store.get(object)) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return { bytes, type: object.type };
}
