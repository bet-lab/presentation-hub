import { expect, it, vi } from 'vitest';
import { createBrowserExperiments } from '../../src/slices/content-landing/browser-experiment.server.ts';
import type { WriteInspection } from '../../src/slices/content-landing/write.wire.ts';

type Service = Parameters<typeof createBrowserExperiments>[0];

it('실험 목록은 라이브를 한 번만 대조하고, 그 대조에서 나온 외부 변경으로 막는다', async () => {
	const external: WriteInspection = { head: 'a'.repeat(40), paths: ['decks/demo/deck.json'], problem: 'external', changes: [] };
	const inspect = vi.fn(async () => external);
	const list = createBrowserExperiments({
		openingWriter: Promise.resolve({ tx: { inspect } }), inspectWriter: async () => ({ root: '/live' }),
		interrupted: () => false, experiments: {}
	} as unknown as Service);
	const response = await list(new Request('http://hub.test/api/experiments'));
	expect(response.status).toBe(409);
	expect(inspect).toHaveBeenCalledTimes(1);
});
