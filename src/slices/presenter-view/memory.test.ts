import { describe, expect, it } from 'vitest';
import { browserMemory } from './memory.client.ts';

const storage = () => {
	const kept = new Map<string, string>();
	return {
		kept,
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => void kept.set(key, value),
		removeItem: (key: string) => void kept.delete(key)
	};
};

describe('발표자 보기의 기억', () => {
	it('적은 것을 다시 연 창에서 꺼내고, null 을 적으면 지운다', () => {
		const localStorage = storage();
		browserMemory({ localStorage }).set('크기', '2');
		expect(browserMemory({ localStorage }).get('크기')).toBe('2');
		browserMemory({ localStorage }).set('크기', null);
		expect(browserMemory({ localStorage }).get('크기')).toBeNull();
		expect(localStorage.kept.size).toBe(0);
	});

	it('저장소가 없거나 막혀 있으면 기억하지 못할 뿐 던지지 않는다', () => {
		const refused = {
			get localStorage(): never {
				throw new DOMException('막힘', 'SecurityError');
			}
		};
		for (const win of [{}, refused]) {
			const memory = browserMemory(win);
			expect(() => memory.set('크기', '2')).not.toThrow();
			expect(memory.get('크기')).toBeNull();
		}
	});
});
