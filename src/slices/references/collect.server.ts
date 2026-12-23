/** 매체 원문은 기기에 먼저 놓고 항목과 함께 승인받을 메타·파생 관계만 돌려준다. */
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { collectEffect } from './effect.server.ts';
import type { LibraryItemJson } from './item.wire.ts';
import type { MediaInput, MediaPlan, ReferenceMediaPorts } from './ports.ts';
import { collectSite, type WebCollectionOptions } from './site.server.ts';

/** 새 항목은 기존 메모를 덮지 않도록 매번 새 이름을 받는다. */
export function newFields(kind: 'deck' | 'site' | 'effect', title: string, media: MediaPlan) {
	return {
		v: 1 as const, id: kind + '-' + randomBytes(12).toString('hex'), title,
		collected: { at: new Date().toISOString(), how: 'ref:' + kind },
		tags: [], media: [...new Set(media.added.map(({ ref }) => ref))],
		rights: { note: '이용 조건을 확인하지 못했습니다.' }
	};
}

/** 같은 형식의 여러 쪽도 차례가 바뀌지 않았는지 원본 바이트와 대조한다. */
export async function prepareMedia(
	root: string, ports: Pick<ReferenceMediaPorts, 'prepare'>, inputs: (MediaInput & { type: string })[]
): Promise<MediaPlan> {
	const plan = await ports.prepare(root, inputs.map(({ name, bytes }) => ({ name, bytes })));
	if (plan.added.length !== inputs.length || inputs.some(({ name, bytes, type }, index) => {
		const entry = plan.added[index];
		return entry.name !== name || entry.type !== type || entry.size !== bytes.byteLength ||
			entry.ref !== 'media:' + createHash('sha256').update(bytes).digest('hex');
	})) throw new Error('준비한 매체의 차례·형식·크기 또는 해시가 입력과 다릅니다.');
	return plan;
}

/** 파일 하나와 그 파일이 가리키는 매체를 한 번에 넘긴다. */
export type PreparedItem = { item: LibraryItemJson; media: MediaPlan };

/** 캡처의 순서를 유지한다. 같은 그림이 여러 번 나와도 화면 수를 줄이지 않는다. */
export async function siteItem(
	root: string, ports: ReferenceMediaPorts, url: string, options: WebCollectionOptions
): Promise<PreparedItem> {
	const site = await collectSite(url, options);
	try {
		const images = await Promise.all(site.captures.map(async ({ path }, i) =>
			({ name: `capture-${i + 1}.png`, bytes: await readFile(path), type: 'image/png' })));
		const media = await prepareMedia(root, ports, [
			{ name: 'scroll.mp4', bytes: await readFile(site.recording), type: 'video/mp4' }, ...images
		]);
		const [recording, ...captures] = media.added;
		return { media, item: {
			...newFields('site', site.title, media), kind: 'site', url: site.url, notes: site.notes,
			detail: { captures: captures.map(({ ref }) => ref), recording: recording.ref, colors: site.colors, fonts: site.fonts }
		} };
	} finally {
		await site.dispose();
	}
}

/** 로컬 영상일 때는 경로를 항목이나 매체 이름에 싣지 않는다. */
export async function effectItem(
	root: string, ports: ReferenceMediaPorts, input: string, from: number, to: number, options: WebCollectionOptions
): Promise<PreparedItem> {
	const effect = await collectEffect(input, from, to, options);
	try {
		const media = await prepareMedia(root, ports, [
			{ name: 'clip.mp4', bytes: await readFile(effect.recording), type: 'video/mp4' }
		]);
		return { media, item: {
			...newFields('effect', effect.title, media), kind: 'effect', ...(effect.url && { url: effect.url }),
			notes: effect.notes, detail: { recording: media.added[0].ref, clip: effect.clip }
		} };
	} finally {
		await effect.dispose();
	}
}
