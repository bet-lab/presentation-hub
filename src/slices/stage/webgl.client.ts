// 내린 구간의 WebGL 컨텍스트를 놓는다. 브라우저는 한 문서에 살아 있는 WebGL 컨텍스트 수에 한도를 두고(16 안팎), 넘으면 가장 오래된
// 것을 잃게 하고 콘솔에 경고를 적는다. 뗀 캔버스의 컨텍스트는 쓰레기 수거가 거둘 때까지 살아 있으므로, 구간을 오가며 장면을 올리고
// 내리면 곧 한도에 닿는다. 그래서 구간을 내릴 때 그 구간의 캔버스마다 WEBGL_lose_context 로 컨텍스트를 바로 놓는다.
//
// 컨텍스트를 새로 만들지 않는다. getContext('webgl') 은 컨텍스트가 없는 캔버스에 새 컨텍스트를 만든다. 캔버스는 처음 만든 종류의
// 컨텍스트만 갖고 다른 종류를 물으면 null 을 주므로, 먼저 2D 를 묻는다. 2D 컨텍스트가 오면(이미 2D 이거나, 컨텍스트가 없어 지금 2D 가
// 생겼다) WebGL 캔버스가 아니다. null 이면 이미 다른 종류의 컨텍스트가 있으니, WebGL 을 물어도 새로 만들지 않고 있던 것을 얻는다.
// 화면 밖으로 넘긴 캔버스(transferControlToOffscreen)는 getContext 가 던진다. 받아서 넘어간다.

/** root 안의 캔버스. 장면의 destroy 가 제 캔버스를 뗄 수 있으므로 destroy 를 부르기 전에 모은다 */
export function canvasesIn(root: ParentNode): readonly HTMLCanvasElement[] {
	return [...root.querySelectorAll('canvas')];
}

/**
 * 화면에 낸 뒤에도 그린 것을 읽을 수 있는 컨텍스트인지. WebGL 은 preserveDrawingBuffer 를 켜지 않으면 화면에 낸 다음 버퍼를 비운다. WebGPU 처럼
 * 여기서 모르는 것은 읽을 수 없는 것으로 친다
 */
export const keepsDrawing = (context: unknown): boolean =>
	(context instanceof WebGLRenderingContext || context instanceof WebGL2RenderingContext) && context.getContextAttributes()?.preserveDrawingBuffer === true;

/** 캔버스가 이미 가진 WebGL 컨텍스트. 없으면 null 이다. 이 캔버스에 WebGL 컨텍스트를 새로 만들지 않는다 */
export function existingWebGL(canvas: HTMLCanvasElement): WebGLRenderingContext | WebGL2RenderingContext | null {
	if (canvas.getContext('2d') !== null) return null;
	return canvas.getContext('webgl2') ?? canvas.getContext('webgl');
}

/** 캔버스마다 WebGL 컨텍스트를 놓는다. 장면의 destroy 가 끝난 뒤에 부른다(장면의 정리 코드는 살아 있는 컨텍스트로 돈다) */
export function loseWebGLContexts(canvases: readonly HTMLCanvasElement[]): void {
	for (const canvas of canvases) {
		let gl: WebGLRenderingContext | WebGL2RenderingContext | null;
		try {
			gl = existingWebGL(canvas);
		} catch {
			continue;
		}
		if (gl === null || gl.isContextLost()) continue;
		gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
