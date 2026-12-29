import { expect, it, vi } from 'vitest';
import { createBrowserExperiments } from '../../src/slices/content-landing/browser-experiment.server.ts';
import { prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import type { WriteInspection } from '../../src/slices/content-landing/write.wire.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { fixture } from './deck-save-fixture.ts';

type Service = Parameters<typeof createBrowserExperiments>[0];

it('실험 목록은 라이브를 한 번만 대조하고, 그 대조에서 나온 외부 변경으로 막는다', async () => {
	const { root } = await fixture();
	const live = await prepareWriter({ hubRoot: HUB, contentRoot: root }, { readCheckout });
	if ('message' in live) throw new Error(live.message);
	const external: WriteInspection = { head: 'a'.repeat(40), paths: ['decks/demo/deck.json'], problem: 'external', changes: [] };
	const inspect = vi.fn(async () => external);
	const list = createBrowserExperiments({
		openingWriter: Promise.resolve({ tx: { inspect } }), inspectWriter: async () => live,
		interrupted: () => false, experiments: {}
	} as unknown as Service);
	const response = await list(new Request('http://hub.test/api/experiments'));
	expect(response.status).toBe(409);
	expect(inspect).toHaveBeenCalledTimes(1);
});
