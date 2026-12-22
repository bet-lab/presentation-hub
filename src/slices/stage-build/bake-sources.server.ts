import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { BakeSelectionJson } from './auto-bake.wire.ts';

export type Roots = { hubRoot: string; contentRoot: string };
export type BakeSourcePorts = {
	readCheckout: (folder: string) => Promise<{ commonDir: string } | null>;
	deckSourcePaths: (contentRoot: string) => Promise<string[]>;
	mediaSourcePaths: (roots: Roots) => Promise<string[]>;
};

const digest = (value: object): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** 원본에서 선택한 해시로 가는 표와 실제로 쓸 바이트의 해시·픽셀 접근을 함께 묶는다. */
export const bakeMediaHash = ({ media, aliases }: BakeSelectionJson): string => digest({ media, aliases });

/** 라이브와 구운 쪽 모두 openDeck 이 연 지금 판과 selectForBake 가 고른 매체를 쓴다. */
export function bakeInputHashes(deck: object, selection: BakeSelectionJson): { deckHash: string; mediaHash: string } {
	return { deckHash: digest(deck), mediaHash: bakeMediaHash(selection) };
}

/** 매체 폴더나 그 아래 objects, 장면 뿌리 등이 링크로 체크아웃 바깥을 가리켜도 그 실제 폴더를 보호한다. */
export async function protectedRoots(roots: Roots, ports: BakeSourcePorts): Promise<string[]> {
	const { hubRoot, contentRoot } = roots;
	const sources = new Set([hubRoot, contentRoot, ...await ports.deckSourcePaths(contentRoot)]);
	for (const root of [hubRoot, contentRoot]) {
		sources.add(await realpath(root));
		const checkout = await ports.readCheckout(root);
		if (checkout !== null) sources.add(checkout.commonDir);
	}
	const paths = [
		join(hubRoot, 'src'), join(hubRoot, 'src/scenes'), join(hubRoot, 'src/themes'), join(hubRoot, 'src/apps/player'),
		join(contentRoot, 'decks'), join(contentRoot, 'scenes'), join(contentRoot, 'themes'),
		...[hubRoot, contentRoot].flatMap((root) => [join(root, 'package.json'), join(root, 'pnpm-lock.yaml')]),
		...await ports.mediaSourcePaths(roots)
	];
	for (const path of paths) {
		try {
			sources.add(await realpath(path));
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
		}
	}
	return [...sources];
}
