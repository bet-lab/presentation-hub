import { mediaUrl, nextFrame, type Mount, type SceneInput } from '@presentation-hub/scene-kit';

type Props = { clip?: string; texture?: string };

// 영상은 장면 시각(time) 초로 탐색하고, 그림은 WebGL2 텍스처로 한 번 그린다.
// update 의 약속은 그 시각의 프레임이 나오고 video-time 을 적은 뒤에 끝난다. 화면은 입력과 두 매체만으로 정해진다.

// 시험 영상은 24fps 다. 디코더가 낸 프레임의 시각(mediaTime)이 목표에서 반 프레임 안이면 그 목표의 프레임으로 본다
const HALF_FRAME = 1 / 48;
// 프레임 콜백이 없거나 오지 않으면 seeked 뒤 이만큼 프레임을 기다린다(60Hz 에서 약 0.25 초)
const FALLBACK_FRAMES = 15;
const HALF = { width: 640, height: 360 } as const;

const frames = async (n: number): Promise<void> => {
	for (let i = 0; i < n; i++) await nextFrame();
};

const place = (el: HTMLElement, left: number, top: number, width: number, height: number): void => {
	el.style.position = 'absolute';
	el.style.left = `${left}px`;
	el.style.top = `${top}px`;
	el.style.width = `${width}px`;
	el.style.height = `${height}px`;
	el.style.margin = '0';
};

export const mount: Mount<Props> = (target, input) => {
	const doc = target.ownerDocument;
	const root = doc.createElement('div');
	place(root, 0, 0, input.canvas.width, input.canvas.height);
	root.style.background = 'rgb(0, 0, 0)';
	target.append(root);

	const video = doc.createElement('video');
	video.dataset.testid = 'video';
	video.muted = true;
	video.defaultMuted = true;
	video.playsInline = true;
	video.setAttribute('muted', '');
	video.setAttribute('playsinline', '');
	video.preload = 'auto';
	video.style.objectFit = 'fill';
	video.style.display = 'block';
	place(video, 0, 0, HALF.width, HALF.height);

	const canvas = doc.createElement('canvas');
	canvas.dataset.testid = 'texture';
	canvas.width = HALF.width;
	canvas.height = HALF.height;
	canvas.style.display = 'block';
	place(canvas, HALF.width, 0, HALF.width, HALF.height);

	const shownTime = doc.createElement('output');
	shownTime.dataset.testid = 'video-time';
	place(shownTime, 0, HALF.height + 16, HALF.width, 32);
	shownTime.style.color = 'rgb(255, 255, 255)';
	shownTime.style.font = '24px sans-serif';

	root.append(video, canvas, shownTime);

	const { clip, texture } = input.props;
	// 이동마다 번호를 붙인다. 뒤 이동이 오면 앞 이동은 video-time 을 적지 않고 끝난다
	let move = 0;
	// 마지막으로 탐색을 마친 목표 시각. 그 뒤로 새 탐색을 걸면 null 이 된다. 처음은 영상을 불러온 때의 자리(0)다
	let applied: number | null = null;
	let gl: WebGL2RenderingContext | null = null;

	const loaded =
		clip === undefined
			? Promise.resolve()
			: new Promise<void>((resolve, reject) => {
					const onData = (): void => {
						video.removeEventListener('error', onError);
						// 불러온 영상은 0 초에 서 있고, 아직 아무 탐색도 걸지 않았다
						if (!video.seeking && video.currentTime === 0) applied = 0;
						resolve();
					};
					const onError = (): void => {
						video.removeEventListener('loadeddata', onData);
						reject(new Error(`영상을 읽지 못했다: 오류 ${video.error?.code ?? '?'}`));
					};
					video.addEventListener('loadeddata', onData, { once: true });
					video.addEventListener('error', onError, { once: true });
					video.src = mediaUrl(clip);
				});

	// t 초로 탐색한다. 이 이동이 건 seeked 가 오고, 프레임 콜백의 mediaTime 이 t 에서 반 프레임 안이면 끝난다.
	// 앞 탐색이 도는 중에 새 탐색이 오면 새 탐색이 앞 탐색을 대신하고, 두 기다림 모두 마지막 seeked 로 끝난다.
	// 탐색을 건너뛰는 것은 목표가 마지막으로 마친 목표와 똑같고, 그 뒤로 아무 탐색도 걸지 않았을 때뿐이다. 그래서 같은
	// 입력은 거쳐 온 시각과 상관없이 같은 프레임을 그린다(0 → 0.99 → 1 과 0 → 1 이 같다). 앞 이동이 seeked 를 받고
	// 아직 끝나지 않았을 때 마친 목표로 되돌아가도, 영상은 이미 앞 이동의 자리에 있으므로 다시 탐색한다.
	const seek = (t: number, me: number): Promise<void> =>
		new Promise<void>((resolve, reject) => {
			const near = (x: number): boolean => Math.abs(x - t) <= HALF_FRAME;
			if (me !== move) return resolve();
			if (!video.seeking && applied === t) {
				void frames(2).then(resolve);
				return;
			}
			let seeked = false;
			let framed = false;
			let over = false;
			let handle: number | null = null;
			const finish = (error?: Error): void => {
				if (over) return;
				over = true;
				video.removeEventListener('seeked', onSeeked);
				video.removeEventListener('error', onError);
				if (handle !== null) video.cancelVideoFrameCallback(handle);
				handle = null;
				if (error === undefined) resolve();
				else reject(error);
			};
			const watch = (): void => {
				if (typeof video.requestVideoFrameCallback !== 'function') return;
				handle = video.requestVideoFrameCallback((_now, meta) => {
					handle = null;
					if (!near(meta.mediaTime)) return watch();
					framed = true;
					if (seeked) finish();
				});
			};
			// 앞 탐색이 남긴 seeked 는 seeking 이 참인 채로 온다. 버리고 마지막 탐색의 seeked 를 기다린다
			const onSeeked = (): void => {
				if (seeked || video.seeking) return;
				seeked = true;
				if (framed || me !== move) return finish();
				void frames(FALLBACK_FRAMES).then(() => finish());
			};
			const onError = (): void => finish(new Error(`영상을 탐색하지 못했다: 오류 ${video.error?.code ?? '?'}`));
			video.addEventListener('seeked', onSeeked);
			video.addEventListener('error', onError);
			watch();
			// 탐색을 거는 순간부터 영상은 마친 목표에 있지 않다
			applied = null;
			video.currentTime = t;
		});

	const show = async (t: number): Promise<void> => {
		move += 1;
		const me = move;
		if (clip === undefined) return;
		await loaded;
		await seek(t, me);
		if (me !== move) return;
		applied = t;
		shownTime.textContent = video.currentTime.toFixed(1);
	};

	const drawn = texture === undefined ? Promise.resolve() : drawTexture(canvas, mediaUrl(texture)).then((g) => {
		gl = g;
	});

	const ready = Promise.all([drawn, show(input.time)]).then(() => undefined);

	return {
		ready,
		update(next: SceneInput<Props>) {
			return show(next.time);
		},
		destroy() {
			move += 1;
			gl?.getExtension('WEBGL_lose_context')?.loseContext();
			video.removeAttribute('src');
			video.load();
			root.remove();
		}
	};
};

const VERTEX = `#version 300 es
out vec2 uv;
void main() {
	float x = float(gl_VertexID & 1);
	float y = float(gl_VertexID >> 1);
	uv = vec2(x, 1.0 - y);
	gl_Position = vec4(x * 2.0 - 1.0, y * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D tex;
in vec2 uv;
out vec4 color;
void main() {
	color = texture(tex, uv);
}`;

// 그림을 디코드해 텍스처로 올리고, 캔버스를 채우는 사각형 하나를 한 번 그린다
async function drawTexture(canvas: HTMLCanvasElement, src: string): Promise<WebGL2RenderingContext> {
	const image = new Image();
	image.src = src;
	await image.decode();
	const gl = canvas.getContext('webgl2');
	if (gl === null) throw new Error('WebGL2 를 쓸 수 없다');
	const program = linkProgram(gl);
	gl.useProgram(program);
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
	gl.uniform1i(gl.getUniformLocation(program, 'tex'), 0);
	gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	const error = gl.getError();
	if (error !== gl.NO_ERROR) throw new Error(`WebGL 오류 ${error}`);
	// 그린 것이 화면에 나간 뒤에 끝난다
	await nextFrame();
	return gl;
}

function linkProgram(gl: WebGL2RenderingContext): WebGLProgram {
	const program = gl.createProgram();
	for (const [type, source] of [
		[gl.VERTEX_SHADER, VERTEX],
		[gl.FRAGMENT_SHADER, FRAGMENT]
	] as const) {
		const shader = gl.createShader(type);
		if (shader === null) throw new Error('셰이더를 만들지 못했다');
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`셰이더 컴파일 실패: ${gl.getShaderInfoLog(shader)}`);
		gl.attachShader(program, shader);
	}
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`셰이더 연결 실패: ${gl.getProgramInfoLog(program)}`);
	return program;
}
