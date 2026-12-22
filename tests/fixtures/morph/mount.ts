import type { Mount } from '@presentation-hub/scene-kit';

/** 불투명한 배경과 시각 띠 위에 두 그림을 그린다. 가림과 복구는 서로 독립이어야 한다. */
export const mount: Mount = (target, input) => {
	const canvas = target.ownerDocument.createElement('canvas');
	canvas.width = input.canvas.width;
	canvas.height = input.canvas.height;
	target.append(canvas);
	const context = canvas.getContext('2d');
	if (!context) throw new Error('캔버스를 열 수 없다');
	const right = input.props.side === 'right';
	const state = input.props.state;
	const hidden = new Set<string>();
	const pictures = [
		{ name: 'heading', color: '#f02030', rect: right
			? { x: 880, y: 260, width: 240, height: 120 } : { x: 80, y: 100, width: 160, height: 80 } },
		{ name: 'mark', color: '#20f030', rect: right
			? { x: 240, y: 420, width: 120, height: 80 } : { x: 1040, y: 500, width: 80, height: 80 } }
	].filter(({ name }) => state !== 'none' && !(state === 'partial' && name === 'mark'));
	let current = input;

	/** 무대가 시간을 흘리거나 잘못된 입력을 넘기면 띠의 위치와 길이가 달라진다. */
	const paint = () => {
		const { phase, time, progress, seed } = current;
		Object.assign(canvas.dataset, { phase, time, progress, seed });
		context.fillStyle = right ? '#304050' : '#102030';
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.fillStyle = 'white';
		context.fillRect(seed + Math.round(time * 100), 640, 60 + progress * 100, 40);
		for (const { name, rect, color } of pictures) {
			if (hidden.has(name)) continue;
			context.fillStyle = color;
			context.fillRect(rect.x, rect.y, rect.width, rect.height);
		}
	};
	paint();
	return {
		ready: state === 'wait-ready' ? new Promise<void>((resolve, reject) => {
			canvas.addEventListener('finish', (event) => {
				if (event instanceof CustomEvent && event.detail === 'fail') reject(new Error('도착 준비 실패'));
				else resolve();
			}, { once: true });
		}) : undefined,
		update(next) {
			if (state === 'reject-active' && next.phase === 'active') return Promise.reject(new Error('도착 갱신 실패'));
			current = next;
			paint();
			// 그림을 바꾼 뒤에 실패한다. 무대가 다시 그리지 않으면 잘못된 띠가 남는다.
			if (state === 'reject-half' && next.phase === 'active' && next.progress > 0.5) return Promise.reject(new Error('다음 멈춤점 실패'));
			// 미리 올릴 때는 준비된다. 전환에 들어가야만 거절하거나 브라우저 시험의 해제 신호를 기다린다.
			if (next.phase !== 'entering') return;
			if (state === 'reject') return Promise.reject(new Error('그림 준비 실패'));
			if (state === 'delay') {
				canvas.dataset.waiting = 'true';
				return new Promise<void>((resolve) => {
					canvas.addEventListener('release', () => {
						delete canvas.dataset.waiting;
						resolve();
					}, { once: true });
				});
			}
		},
		collectAnchor(name) {
			const picture = pictures.find((item) => item.name === name);
			if (!picture) return null;
			const { rect, color } = picture;
			return {
				rect,
				draw(buffer) {
					buffer.fillStyle = color;
					buffer.fillRect(0, 0, rect.width, rect.height);
				},
				hide() {
					hidden.add(name);
					paint();
					return () => {
						hidden.delete(name);
						paint();
					};
				}
			};
		},
		destroy() { canvas.remove(); }
	};
};
