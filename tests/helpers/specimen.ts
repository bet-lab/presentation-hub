import { cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { openDeckText } from '../../src/slices/deck-editing/index.server.ts';
import { segmentMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { withBuiltinSvg } from '../../src/slices/media/index.server.ts';
import { previewDeck } from '../../src/slices/scene-catalog/index.server.ts';
import { sceneMetasOf, type GenerationsJson } from '../../src/slices/stage-build/index.server.ts';
import { specimenDeck, specimenPictures } from '../../src/slices/themes/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { FIXTURE_CONTENT } from './build.ts';

// 예제 덱·매체·테마·내용 장면을 복사하지 않는다.
export async function emptyContent(root: string) {
	for (const name of ['package.json', 'pnpm-lock.yaml']) await cp(join(FIXTURE_CONTENT, name), join(root, name));
	for (const folder of ['decks', 'scenes', 'themes']) await mkdir(join(root, folder));
}

const unexpected = async (): Promise<never> => { throw new Error('내용 덱이나 매체를 읽었다'); };
export const diagram = withBuiltinSvg({ serve: unexpected, verified: unexpected }, specimenPictures);

export function specimenPorts(current: GenerationsJson) {
	const scenes = sceneMetasOf(current);
	return {
		open: unexpected,
		specimen: (height: 720 | 800, language: 'ko' | 'en') => openDeckText(specimenDeck(height, diagram.refs, language), scenes),
		expand: (input: Parameters<typeof expandDeck>[0]) => expandDeck(input, scenes),
		preview: previewDeck,
		hashes: (segment: Parameters<typeof segmentMediaUses>[0][number]) =>
			segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice(6)),
		hasMedia: diagram.verified
	};
}
