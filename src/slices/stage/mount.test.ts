import type { SceneInput } from '@presentation-hub/scene-kit/core';
import { expect, it, vi } from 'vitest';
import type { SceneModule } from './message.wire.ts';
import { mountSceneModule } from './mount.client.ts';

it('무대는 명령형 장면의 앵커를 그대로 넘긴다. 그림을 따로 고정하고 원본만 가렸다가 되돌릴 수 있다', () => {
	const input: SceneInput = {
		progress: 0, time: 0, props: {}, phase: 'idle', mode: 'present', seed: 1, canvas: { width: 1280, height: 720 }
	};
	const original = new Map([['heading', '제목'], ['caption', '설명']]);
	const module: SceneModule = {
		scene: { anchors: ['heading', 'caption'] },
		configureMedia() {},
		mount() {
			return {
				update() {},
				destroy() {},
				collectAnchor(name) {
					const text = original.get(name);
					if (text === undefined) return null;
					return {
						rect: { x: 40, y: 20, width: 80, height: 30 },
						draw(context) {
							context.fillText(text, 0, 20);
						},
						hide() {
							original.delete(name);
							return () => { original.set(name, text); };
						}
					};
				}
			};
		}
	};
	const mounted = mountSceneModule(document.createElement('div'), module, input, (ref) => ref);
	expect(mounted.collectAnchor?.('absent')).toBeNull();
	const heading = mounted.collectAnchor?.('heading');
	if (!heading) throw new Error('제목 앵커가 없다');
	expect(heading.rect).toEqual({ x: 40, y: 20, width: 80, height: 30 });
	// jsdom 에서는 별도 버퍼에 쓴 글과 위치를 기록한다
	const buffer = document.createElement('canvas');
	const fillText = vi.fn();
	Object.defineProperty(buffer, 'getContext', { value: () => ({ fillText }) });
	const context = buffer.getContext('2d');
	if (!context) throw new Error('그림을 담을 버퍼가 없다');
	heading.draw(context);
	const restore = heading.hide();
	expect([...original]).toEqual([['caption', '설명']]);
	expect(mounted.collectAnchor?.('heading')).toBeNull();
	restore();
	expect(original.get('heading')).toBe('제목');
	expect(fillText.mock.calls).toEqual([['제목', 0, 20]]);
	mounted.destroy();
});
