/** 허브가 함께 싣는 예제 애셋을 내 자료로 옮긴다. 항목의 글을 고치지 않으므로 출처와 이용 조건이 그대로 따라온다. */
import { prepareMedia } from './collect.server.ts';
import { placeExample } from './example.wire.ts';
import { itemPath, referenceInputs } from './files.wire.ts';
import { itemMediaUses, readItems } from './item.wire.ts';
import type { MediaPlan, ReferenceFile, ReferenceMediaPorts, ReferenceResult } from './ports.ts';

/** 예제 내용 폴더의 라이브러리 파일과 매체 원본이다. 읽을 수 있는 폴더가 없으면 root가 null이다. */
export type ExampleSource = {
	root(): Promise<string | null>;
	files(root: string): Promise<ReferenceResult<ReferenceFile[]>>;
	media(ref: string): Promise<Uint8Array>;
};
type Ports = Pick<ReferenceMediaPorts, 'prepare'> & {
	type(bytes: Uint8Array): string | null;
	/** 저장할 판의 원문이다. 없으면 null이다. */
	read(path: string): Promise<Uint8Array | null>;
};

function itemsOf(files: readonly ReferenceFile[]) {
	const checked = readItems(referenceInputs(files.filter(({ path }) => path.startsWith('library/items/'))).items, null);
	return checked.ok ? checked.value : [];
}

/** 애셋과 그 원본의 원문을 검사한 값과 짝지어 찾는다. */
function readExample(files: readonly ReferenceFile[], id: string) {
	const items = itemsOf(files);
	const pick = (id: string) => {
		const file = files.find(({ path }) => path === itemPath(id));
		const item = items.find((entry) => entry.id === id);
		return file && item ? { file, item } : null;
	};
	const asset = pick(id);
	const source = asset?.item.kind === 'asset' ? pick(asset.item.from) : null;
	return asset && source ? { asset, source } : null;
}

/** 같은 원본이 이미 내 자료에 있으면 그대로 두고 애셋만 더한다. id만 같은 다른 원본이면 taken에 그 id를 담고 아무것도 준비하지 않는다. */
export async function adoptExample(root: string, id: string, examples: ExampleSource, ports: Ports):
	Promise<{ files: ReferenceFile[]; asset: ReferenceFile; media: MediaPlan['files'] } | { taken: string } | null> {
	const folder = await examples.root();
	const library = folder ? await examples.files(folder) : null;
	const example = library?.ok ? readExample(library.value, id) : null;
	if (!example) return null;
	const { asset, source } = example;
	const bytes = await ports.read(source.file.path);
	if (bytes) {
		// 읽지 못하는 원본도 같은 자료라고 볼 수 없다.
		const kept = itemsOf([{ path: source.file.path, bytes }]);
		if (!kept.length || placeExample(kept, asset.item, source.item) !== 'new') return { taken: source.item.id };
	}
	const added = bytes ? [asset] : [source, asset];
	const refs = [...new Set(added.flatMap(({ item }) => itemMediaUses(item).map(({ sha256 }) => 'media:' + sha256)))];
	const inputs = await Promise.all(refs.map(async (ref) => {
		const bytes = await examples.media(ref);
		return { name: ref.slice('media:'.length), bytes, type: ports.type(bytes) ?? '' };
	}));
	const plan = inputs.length ? await prepareMedia(root, ports, inputs) : { added: [], files: [] };
	if (plan.added.some(({ ref }, i) => ref !== refs[i])) throw new Error('예제의 매체가 항목이 적은 파일과 다릅니다.');
	return { files: added.map(({ file }) => file), asset: asset.file, media: plan.files };
}
