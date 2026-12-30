/** 허브가 함께 싣는 예제 애셋을 내 자료로 옮긴다. 항목의 글을 고치지 않으므로 출처와 이용 조건이 그대로 따라온다. */
import { prepareMedia } from './collect.server.ts';
import { itemPath, referenceInputs } from './files.wire.ts';
import { itemMediaUses, readItems } from './item.wire.ts';
import type { MediaPlan, ReferenceFile, ReferenceMediaPorts, ReferenceResult } from './ports.ts';

/** 예제 내용 폴더의 라이브러리 파일과 매체 원본이다. */
export type ExampleSource = { files(): Promise<ReferenceResult<ReferenceFile[]>>; media(ref: string): Promise<Uint8Array> };
type Ports = Pick<ReferenceMediaPorts, 'prepare'> & {
	type(bytes: Uint8Array): string | null;
	/** 저장할 판에 그 파일이 있는가. */
	has(path: string): Promise<boolean>;
};

/** 애셋과 그 원본의 원문을 검사한 값과 짝지어 찾는다. */
function readExample(files: readonly ReferenceFile[], id: string) {
	const { items } = referenceInputs(files.filter(({ path }) => path.startsWith('library/items/')));
	const checked = readItems(items, null);
	const pick = (id: string) => {
		const file = files.find(({ path }) => path === itemPath(id));
		const item = checked.ok ? checked.value.find((entry) => entry.id === id) : undefined;
		return file && item ? { file, item } : null;
	};
	const asset = pick(id);
	const source = asset?.item.kind === 'asset' ? pick(asset.item.from) : null;
	return asset && source ? { asset, source } : null;
}

/** 원본이 이미 내 자료에 있으면 그대로 두고 애셋만 더한다. */
export async function adoptExample(root: string, id: string, examples: ExampleSource, ports: Ports):
	Promise<{ files: ReferenceFile[]; asset: ReferenceFile; media: MediaPlan['files'] } | null> {
	const library = await examples.files();
	const example = library.ok ? readExample(library.value, id) : null;
	if (!example) return null;
	const { asset, source } = example;
	const added = await ports.has(source.file.path) ? [asset] : [source, asset];
	const refs = [...new Set(added.flatMap(({ item }) => itemMediaUses(item).map(({ sha256 }) => 'media:' + sha256)))];
	const inputs = await Promise.all(refs.map(async (ref) => {
		const bytes = await examples.media(ref);
		return { name: ref.slice('media:'.length), bytes, type: ports.type(bytes) ?? '' };
	}));
	const plan = inputs.length ? await prepareMedia(root, ports, inputs) : { added: [], files: [] };
	if (plan.added.some(({ ref }, i) => ref !== refs[i])) throw new Error('예제의 매체가 항목이 적은 파일과 다릅니다.');
	return { files: added.map(({ file }) => file), asset: asset.file, media: plan.files };
}
