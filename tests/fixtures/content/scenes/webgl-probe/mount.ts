import type { Mount } from '@presentation-hub/scene-kit';

// mount 에서 캔버스에 WebGL 컨텍스트를 만들고 한 번 그리는 장면. 무대가 구간을 내릴 때 컨텍스트를 놓는지 보는 시험이 쓴다.
// 컨텍스트를 얻었는지를 그 캔버스의 data-webgl 에 적는다(got: 얻어 그렸다, none: 얻지 못했다, lost: 잃었다). 얻지 못하면 시험이
// 빈 시험이 되므로 시험이 이 값을 단언한다. 2D 캔버스와 컨텍스트 없는 캔버스도 함께 두어, 무대가 그 둘에 WebGL 컨텍스트를 만들지
// 않는지 볼 수 있게 한다(data-probe 로 가린다). destroy 는 제 캔버스를 DOM 에서 뗀다.
export const mount: Mount = (target, input) => {
	const doc = target.ownerDocument;
	const fill = (canvas: HTMLCanvasElement, probe: string): HTMLCanvasElement => {
		canvas.dataset.probe = probe;
		canvas.width = input.canvas.width / 4;
		canvas.height = input.canvas.height / 4;
		canvas.style.position = 'absolute';
		canvas.style.inset = '0';
		canvas.style.width = '100%';
		canvas.style.height = '100%';
		return canvas;
	};

	const glCanvas = fill(doc.createElement('canvas'), 'webgl');
	glCanvas.addEventListener('webglcontextlost', () => {
		glCanvas.dataset.webgl = 'lost';
	});
	const gl = glCanvas.getContext('webgl');
	if (gl === null) {
		glCanvas.dataset.webgl = 'none';
	} else {
		gl.clearColor(0.15, 0.35, 0.65, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
		glCanvas.dataset.webgl = 'got';
	}

	const flat = fill(doc.createElement('canvas'), '2d');
	const ctx = flat.getContext('2d');
	if (ctx !== null) {
		ctx.fillStyle = 'rgb(240, 200, 60)';
		ctx.fillRect(flat.width / 4, flat.height / 4, flat.width / 2, flat.height / 2);
	}

	const blank = fill(doc.createElement('canvas'), 'blank');
	target.append(glCanvas, flat, blank);
	return {
		update() {},
		destroy() {
			glCanvas.remove();
			flat.remove();
			blank.remove();
		}
	};
};
