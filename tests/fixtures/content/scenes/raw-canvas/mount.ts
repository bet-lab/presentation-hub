import { mediaUrl, type Mount, type SceneInput } from '@presentation-hub/scene-kit';

type Props = { background?: string };

// Svelte 없이 2D 캔버스를 직접 그리는 장면. 화면은 입력과 배경 그림만으로 정해진다.
export const mount: Mount<Props> = (target, input) => {
	const doc = target.ownerDocument;
	const canvas = doc.createElement('canvas');
	const image = doc.createElement('img');
	target.append(canvas);
	let current = input;

	const draw = (): void => {
		canvas.width = current.canvas.width;
		canvas.height = current.canvas.height;
		const ctx = canvas.getContext('2d');
		if (ctx === null) return;
		ctx.fillStyle = `rgb(${Math.round(40 + 200 * current.progress)}, 80, 120)`;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		if (image.complete && image.naturalWidth > 0) ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
	};

	// 배경은 매체 주소로만 읽는다. 어느 주소를 그리는지 캔버스에 남긴다
	const ref = current.props.background;
	const ready =
		ref === undefined
			? Promise.resolve()
			: new Promise<void>((resolve, reject) => {
					const url = mediaUrl(ref);
					canvas.dataset.background = url;
					image.onload = () => {
						draw();
						resolve();
					};
					image.onerror = () => reject(new Error(`배경을 읽지 못했다: ${url}`));
					image.src = url;
				});

	draw();
	return {
		ready,
		update(next: SceneInput<Props>) {
			current = next;
			draw();
		},
		destroy() {
			canvas.remove();
		}
	};
};
