/** 직접 올린 그림 하나로 원본 항목과 애셋을 함께 짓는다. 애셋은 늘 원본을 가리키므로 올린 파일도 원본을 하나 남긴다. */
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { assetFile } from './asset.server.ts';
import { prepareMedia } from './collect.server.ts';
import { ItemId } from './item.values.ts';
import { isWebAddress, readItems, type LibraryItemJson } from './item.wire.ts';
import type { MediaInput, MediaPlan, ReferenceFile, ReferenceMediaPorts } from './ports.ts';
import { UPLOADED } from './removal.wire.ts';

const SVG = 'image/svg+xml';

type Upload = { id: string; title: string; source: string; rights: string; file: MediaInput };
type Media = Pick<ReferenceMediaPorts, 'prepare'> & { type(bytes: Uint8Array): string | null };

/** 출처가 웹 주소면 항목의 주소로, 아니면 가져온 방법에 적는다. SVG는 자를 화소가 없어 원본의 캡처로 두지 않는다. */
function original(input: Upload, ref: string, type: string, at: string): LibraryItemJson {
	const source = input.source.trim();
	const web = isWebAddress(source);
	return {
		v: 1, kind: 'site', id: 'site-' + randomBytes(12).toString('hex'), title: input.title.trim(), ...(web && { url: source }),
		collected: { at, how: web ? UPLOADED : UPLOADED + ' · ' + source }, tags: [], media: [ref], rights: { note: input.rights.trim() },
		...(type !== SVG && { detail: { captures: [ref] } })
	};
}

/** 머리만 멀쩡하고 뒤가 잘리거나 깨진 그림을 거른다. SVG는 서버에서 그리지 않는다. */
const whole = (bytes: Uint8Array) => sharp(bytes, { failOn: 'error' }).stats().then(() => true, () => false);

/** 형식은 파일 이름이 아니라 바이트로 가른다. 그림이 아니거나 끝까지 읽히지 않으면 기기에도 놓지 않는다. */
export async function uploadAsset(root: string, input: Upload, ports: Media):
	Promise<{ files: ReferenceFile[]; asset: ReferenceFile; media: MediaPlan['files'] } | null> {
	const type = ports.type(input.file.bytes);
	if (!type?.startsWith('image/') || (type !== SVG && !await whole(input.file.bytes))) return null;
	const plan = await prepareMedia(root, ports, [{ ...input.file, type }]);
	const { ref } = plan.added[0];
	const at = new Date().toISOString();
	const item = original(input, ref, type, at);
	const file = ItemId.parse(item.id)?.path();
	if (!file || !readItems([{ file, raw: item }], null).ok) return null;
	const asset = assetFile(input.id, item.title, item, { kind: type === SVG ? 'svg' : 'image', value: ref }, item.collected.how, at);
	if (!asset) return null;
	const source = { path: file, bytes: new TextEncoder().encode(JSON.stringify(item, null, '\t') + '\n') };
	return { files: [source, asset], asset, media: plan.files };
}
