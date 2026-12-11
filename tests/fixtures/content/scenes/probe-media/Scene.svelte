<script lang="ts">
	// 이동마다 영상을 장면 시각(time)으로 탐색하고, 그림을 WebGL2 텍스처로 한 번 그린다.
	// 둘이 모두 끝나면 그 이동의 번호로 준비됨을 알린다(6.3절).
	import { MEDIA_REF, useMedia, type MediaRef, type SceneComponentProps } from '@presentation-hub/scene-kit';

	let { props, time, move, ready, fail }: SceneComponentProps = $props();
	const resolve = useMedia();

	// 시험 영상은 24fps 다. 목표에서 한 프레임 안이면 그 자리로 본다.
	const FRAME = 1 / 24;
	const SEEK_LIMIT_MS = 3000;
	// seeked 뒤 이만큼 프레임 콜백이 오지 않으면 대체 경로로 본다.
	const FRAME_WAIT_MS = 250;

	const refOf = (value: unknown): MediaRef | null =>
		typeof value === 'string' && MEDIA_REF.test(value) ? (value as MediaRef) : null;
	const clip = $derived(refOf(props.clip));
	const texture = $derived(refOf(props.texture));

	let video = $state<HTMLVideoElement>();
	let canvas = $state<HTMLCanvasElement>();

	// 텍스처를 그리는 일. 이동마다 이것을 함께 기다린다. 이동 효과보다 먼저 선언해 먼저 돈다.
	let textureDone: Promise<void> = Promise.resolve();

	$effect(() => {
		const c = canvas;
		const ref = texture;
		if (!c || !ref) {
			textureDone = Promise.resolve();
			return;
		}
		const gl = c.getContext('webgl2');
		let live = true;
		textureDone = gl ? drawTexture(gl, resolve(ref), () => live) : Promise.reject(new Error('WebGL2 를 쓸 수 없다'));
		// 기다리는 쪽은 이동 효과다. 그 전에 거절돼도 처리되지 않은 거절로 알리지 않는다.
		textureDone.catch(() => undefined);
		// 내려갈 때 컨텍스트를 놓는다.
		return () => {
			live = false;
			gl?.getExtension('WEBGL_lose_context')?.loseContext();
		};
	});

	$effect(() => {
		const m = move;
		const t = time;
		const v = clip ? video : undefined;
		const work = new AbortController();
		Promise.all([textureDone, v && seekTo(v, t, work.signal)]).then(
			() => {
				if (!work.signal.aborted) ready(m);
			},
			(e: unknown) => {
				if (!work.signal.aborted) fail(m, e instanceof Error ? e.message : String(e));
			}
		);
		// 새 이동이 오거나 내려가면 이 이동의 기다림을 취소한다.
		return () => work.abort();
	});

	// 영상 하나를 t 초로 탐색한다. 끝나는 것은 이 이동이 건 seeked 가 오고, 프레임 콜백의 mediaTime 이 목표에서
	// 한 프레임 안일 때다. 프레임 콜백이 seeked 뒤 FRAME_WAIT_MS 안에 오지 않으면 rAF 두 번 뒤의 currentTime 으로 본다.
	// 이 대체 경로는 그 프레임이 화면에 그려졌음을 보장하지 않는다. 시험은 화면 색으로도 확인한다.
	function seekTo(v: HTMLVideoElement, t: number, signal: AbortSignal): Promise<void> {
		return new Promise((done, reject) => {
			const undo: (() => void)[] = [];
			let settled = false;
			const finish = (err?: Error) => {
				if (settled) return;
				settled = true;
				for (const u of undo.splice(0)) u();
				if (err) reject(err);
				else done();
			};
			const listen = (target: EventTarget, type: string, fn: () => void) => {
				target.addEventListener(type, fn);
				undo.push(() => target.removeEventListener(type, fn));
			};
			const after = (ms: number, fn: () => void) => {
				const id = setTimeout(fn, ms);
				undo.push(() => clearTimeout(id));
			};
			const near = (x: number) => Math.abs(x - t) <= FRAME;

			listen(signal, 'abort', () => finish(new Error('이동이 바뀌어 취소했다')));
			after(SEEK_LIMIT_MS, () => finish(new Error('video seek timeout')));

			const seek = () => {
				if (settled) return;
				// 이미 그 자리에 멈춰 있으면 탐색하지 않는다.
				if (near(v.currentTime) && !v.seeking) return finish();
				let seeked = false;
				let framed = false;
				let frame: number | null = null;
				const watchFrame = () => {
					frame = v.requestVideoFrameCallback((_now, meta) => {
						frame = null;
						if (!near(meta.mediaTime)) return watchFrame();
						framed = true;
						if (seeked) finish();
					});
				};
				undo.push(() => {
					if (frame !== null) v.cancelVideoFrameCallback(frame);
				});
				// seeked 수신기와 프레임 콜백을 먼저 걸고 currentTime 을 정한다.
				listen(v, 'seeked', () => {
					// 앞 탐색이 남긴 seeked 는 이 이동의 것이 아니다. currentTime 을 정한 때부터 이 탐색이 끝날 때까지 seeking 은
					// 참이므로 그동안 온 seeked 는 버린다. seeking 이 거짓인 seeked 는 이 탐색이 끝난 뒤의 것이다.
					if (seeked || v.seeking) return;
					seeked = true;
					if (framed) return finish();
					after(FRAME_WAIT_MS, () =>
						requestAnimationFrame(() =>
							requestAnimationFrame(() => {
								if (near(v.currentTime) && !v.seeking) finish();
							})
						)
					);
				});
				if (typeof v.requestVideoFrameCallback === 'function') watchFrame();
				v.currentTime = t;
			};

			// 아직 첫 프레임이 없으면 loadeddata 를 기다린다. 앞 탐색이 도는 중이면 기다리지 않고 바로 탐색한다. Chrome 은
			// 탐색하는 동안 readyState 를 HAVE_METADATA 로 낮추는데, loadeddata 는 한 번 불러올 때 한 번만 오기 때문이다.
			// 새 탐색이 앞 탐색을 대신한다.
			if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && !v.seeking) listen(v, 'loadeddata', seek);
			else seek();
		});
	}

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

	// 그림을 디코드한 뒤 텍스처로 올리고 캔버스를 채우는 사각형 하나를 한 번 그린다.
	async function drawTexture(gl: WebGL2RenderingContext, src: string, live: () => boolean): Promise<void> {
		const img = new Image();
		img.src = src;
		await img.decode();
		if (!live()) return;
		const program = linkProgram(gl);
		gl.useProgram(program);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
		gl.uniform1i(gl.getUniformLocation(program, 'tex'), 0);
		gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		const error = gl.getError();
		if (error !== gl.NO_ERROR) throw new Error(`WebGL 오류 ${error}`);
	}

	function linkProgram(gl: WebGL2RenderingContext): WebGLProgram {
		const program = gl.createProgram();
		for (const [type, source] of [
			[gl.VERTEX_SHADER, VERTEX],
			[gl.FRAGMENT_SHADER, FRAGMENT]
		] as const) {
			const shader = gl.createShader(type);
			if (!shader) throw new Error('셰이더를 만들지 못했다');
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`셰이더 컴파일 실패: ${gl.getShaderInfoLog(shader)}`);
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`셰이더 연결 실패: ${gl.getProgramInfoLog(program)}`);
		return program;
	}
</script>

<div class="probe">
	{#if clip}
		<video bind:this={video} src={resolve(clip)} muted playsinline preload="auto"></video>
	{/if}
	{#if texture}
		<canvas bind:this={canvas} width="640" height="360"></canvas>
	{/if}
</div>

<style>
	.probe {
		display: grid;
		grid-template-columns: 640px 640px;
		width: 1280px;
		height: 360px;
	}

	video,
	canvas {
		display: block;
		width: 640px;
		height: 360px;
	}

	video {
		grid-column: 1;
		object-fit: fill;
	}

	canvas {
		grid-column: 2;
	}
</style>
