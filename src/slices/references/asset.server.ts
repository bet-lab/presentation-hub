/** 매체 원본은 같은 커밋의 메타와 대조한 기기 바이트만 쓴다. 수집 URL을 다시 열지 않는다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { readAssetSelection } from './asset.wire.ts';
import { prepareMedia } from './collect.server.ts';
import { temporaryCollection, trimRecording } from './effect-video.server.ts';
import { decodeFile } from './files.wire.ts';
import { ItemId } from './item.values.ts';
import { readItems, type LibraryItemJson } from './item.wire.ts';
import type { MediaPlan, ReferenceFile, ReferenceMediaPorts } from './ports.ts';

type Asset = Extract<LibraryItemJson, { kind: 'asset' }>;
type AssetDetail = NonNullable<Asset['detail']>;

/** 수집된 파일의 경로·종류·매체 선언도 기존 v1 항목과 같은 경계에서 확인한다. */
function assetSource(file: ReferenceFile) {
	const decoded = decodeFile(file.path, file.bytes);
	if (!decoded.ok) return null;
	const items = readItems([{ file: file.path, raw: decoded.value }], null);
	const item = items.ok && items.value[0];
	return item && (item.kind === 'site' || item.kind === 'effect' || item.kind === 'deck') ? item : null;
}

/** PDF는 수집 시 만든 쪽 그림을 고른다. 측정값이 없는 칸을 건너뛰어 번호를 당기지 않는다. */
function selectAsset(source: NonNullable<ReturnType<typeof assetSource>>, raw: unknown) {
	const pick = readAssetSelection(raw);
	if (!pick) return null;
	const web = source.kind === 'deck' ? undefined : source.detail;
	const deck = source.kind === 'deck' ? source.detail : undefined;
	switch (pick.kind) {
		case 'crop': {
			const ref = web?.captures?.[pick.capture];
			return ref ? { ...pick, ref } : null;
		}
		case 'clip': {
			const ref = web?.recording;
			return ref && pick.from < pick.to ? { ...pick, ref } : null;
		}
		case 'page': {
			const ref = deck?.pages[pick.page - 1]?.image;
			return ref ? { ...pick, ref } : null;
		}
		case 'palette': {
			const value: string[] = [];
			for (const i of pick.indices) {
				const color = web?.colors?.[i] ?? deck?.measurements?.palette?.[i]?.color.value;
				if (!color) return null;
				value.push(color);
			}
			return { kind: pick.kind, value };
		}
		case 'font': {
			const value = web?.fonts?.[pick.index] ?? deck?.measurements?.type?.[pick.index]?.font?.value;
			return value ? { kind: pick.kind, value } : null;
		}
	}
}

/** 사용자가 편집한 제목과 원본에서 물려받는 칸을 구분한다. 판정·메모는 따라오지 않는다. */
export function assetFile(
	id: string, title: string, source: Pick<LibraryItemJson, 'id' | 'rights' | 'url'>, detail: AssetDetail, how: string, at: string
) {
	const key = ItemId.parse(id);
	if (!key || !id.startsWith('asset-')) return null;
	const item: Asset = {
		v: 1, kind: 'asset', id, title, from: source.id, rights: source.rights, ...(source.url && { url: source.url }),
		collected: { at, how }, tags: [],
		media: detail.kind === 'image' || detail.kind === 'video' || detail.kind === 'svg' ? [detail.value] : [], detail
	};
	const checked = readItems([{ file: key.path(), raw: item }], null, [source.id]);
	if (!checked.ok) return null;
	return { path: key.path(), bytes: new TextEncoder().encode(JSON.stringify(item, null, '\t') + '\n') };
}

type AssetInput = { id: string; title: string; selection: unknown; source: ReferenceFile };
type Media = Pick<ReferenceMediaPorts, 'prepare'> & {
	read(ref: string): Promise<{ type: string; bytes: AsyncIterable<Uint8Array> }>;
};
type Picked = NonNullable<ReturnType<typeof selectAsset>>;

/** FFmpeg에는 전용 임시 폴더 안의 고정 이름만 넘긴다. 원본 검증이 끝나기 전에는 자르지 않는다. */
async function clip(bytes: AsyncIterable<Uint8Array>, from: number, to: number) {
	const result = await temporaryCollection(async (dir) => {
		const input = join(dir, 'recording');
		const output = join(dir, 'clip.mp4');
		await writeFile(input, bytes, { flag: 'wx' });
		await trimRecording(input, from, to, output);
		return { output };
	});
	try {
		return await readFile(result.output);
	} finally {
		await result.dispose();
	}
}

/** 기기 저장소가 마지막 조각에서 해시·형식을 확인할 때까지 기다린다. */
async function crop(bytes: AsyncIterable<Uint8Array>, pick: Extract<Picked, { kind: 'crop' }>) {
	const chunks: Uint8Array[] = [];
	for await (const chunk of bytes) chunks.push(chunk);
	const image = sharp(Buffer.concat(chunks), { failOn: 'error' });
	const { autoOrient, pages } = await image.metadata();
	if ((pages ?? 1) !== 1 || pick.x + pick.width > autoOrient.width || pick.y + pick.height > autoOrient.height) return null;
	return image.autoOrient().extract({ left: pick.x, top: pick.y, width: pick.width, height: pick.height }).png().toBuffer();
}

export async function extractAsset(root: string, input: AssetInput, ports: Media) {
	const source = assetSource(input.source);
	if (!source) return null;
	const pick = selectAsset(source, input.selection);
	if (!pick) return null;

	const result = (detail: AssetDetail, how: string, plan?: MediaPlan) => {
		const file = assetFile(input.id, input.title, source, detail, how, new Date().toISOString());
		return file && { file, files: plan?.files ?? [] };
	};
	if (pick.kind === 'palette') return result(pick, '색 추출');
	if (pick.kind === 'font') return result(pick, '서체 추출');
	const { type, bytes } = await ports.read(pick.ref);
	if (pick.kind === 'clip') {
		if (!type.startsWith('video/')) return null;
		const data = await clip(bytes, pick.from, pick.to);
		const plan = await prepareMedia(root, ports, [{ name: 'clip.mp4', bytes: data, type: 'video/mp4' }]);
		return result({ kind: 'video', value: plan.added[0].ref }, `녹화 ${pick.from}–${pick.to}초`, plan);
	}
	if (!type.startsWith('image/') || type === 'image/svg+xml') return null;
	if (pick.kind === 'page') {
		for await (const chunk of bytes) void chunk;
		return result({ kind: 'image', value: pick.ref }, `PDF ${pick.page}쪽`);
	}
	const data = await crop(bytes, pick);
	if (!data) return null;
	const plan = await prepareMedia(root, ports, [{ name: 'crop.png', bytes: data, type: 'image/png' }]);
	return result({ kind: 'image', value: plan.added[0].ref },
		`캡처 ${pick.capture + 1}의 (${pick.x}, ${pick.y})에서 ${pick.width}×${pick.height}px`, plan);
}
