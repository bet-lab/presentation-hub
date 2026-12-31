import type { CaptureScreens } from './ports.ts';
import {
	CanvasOverflow,
	Drawn,
	Jumped,
	ObjectsMisnamed,
	RenderFailed,
	Returned,
	Revisited,
	Rewound,
	Shot,
	Walked,
	type Rendering,
	type Route
} from './check.model.ts';
import { Detail, Progress, type Canvas } from './check.values.ts';
import type { PngCodec } from './png.server.ts';

// 캡처 문서를 Chrome 으로 열어 찍는다. 플레이어의 캡처 창구(window.__deck)로 정지 자리를 옮기고, 자리마다 화면을 찍고 넘침을 잰다.
// 촬영은 배선이 건 포트로 요청하고 여기서는 경로와 넘침을 정한다.
//
// 찍는 길. 한 구간짜리 덱에서 진행도 0·0.5·1 에 해당하는 정지 자리를 찾는다. 화면마다 닿은 길을 달고, 견줄 기준은 그 길이 정한다
// (compare.decide.ts 의 referenceOf).
// - 걷는 문서: 열어 선 0, 차례로 0.5, 1 을 찍는다(걸어서 처음 닿은 화면. 견줄 때의 기준이고 넘침도 여기서 잰다).
//   그 뒤 0.5 와 0 으로 되감아 다시 찍는다(Rewound).
// - 건너뛰는 문서: 새 문서를 열어 0.5 를 거치지 않고 바로 1 로 가서 찍고(Jumped), 거기서 바로 0 으로 되감아 찍고(Rewound),
//   다시 1 을 밟아 찍고(Revisited), 끝에서 처음으로 0.5 로 돌아와 찍는다(Returned). 이 문서는 0.5 를 그 전에 본 적이 없다.
// 견주는 두 화면은 모두 같은 방법으로 찍는다: 문서 전체를 다시 그리게 한 뒤 찍는다. Chrome 의 합성기는 바뀐 곳만 다시 그려, 같은
// 내용이라도 어떤 화면에서 왔는지에 따라 가장자리 화소가 달라질 수 있다. 다시 그리게 하면 화면이 지금의 DOM 과 스타일만으로 정해져,
// 같은 엔진 안에서 화소 하나까지 같은지를 물을 수 있다.

/**
 * 검사할 세 진행도는 중간에 끼어든 기본 멈춤점을 건너뛴다. 걷기와 건너뛰기는 서로 다른 문서에서 시작한다. 그리기 실패는 그 장면의 그
 * 캔버스에서만 센다. names 가 켜지면 걸어서 닿은 화면마다 물체의 이름도 보고, 같은 잘못은 처음 나온 화면에서 한 번만 적는다
 */
export async function render(
	url: string, canvas: Canvas, codec: PngCodec, capture: CaptureScreens, stops: readonly number[], names = false
): Promise<Rendering> {
	const shots: Shot[] = [];
	const overflows: CanvasOverflow[] = [];
	const misnamed: ObjectsMisnamed[] = [];
	const told = new Set<string>();
	const draw = async (path: [number, Route][]): Promise<void> => {
		const result = await capture({
			url,
			canvas: { w: canvas.width, h: canvas.height },
			stops: stops.length,
			steps: path.map(([at, route]) => {
				const progress = Progress.STEPS[at];
				const index = progress && stops.indexOf(progress.value);
				if (index === undefined || index < 0) throw new Error('검사할 진행도의 정지 자리가 없다');
				return { at: index, inspect: route instanceof Walked, names: names && route instanceof Walked };
			})
		});
		if (!result.ok) {
			throw new Error(result.stop === null ? result.message : `정지 자리 ${result.stop + 1}: ${result.message}`);
		}
		for (const [step, [at, route]] of path.entries()) {
			const progress = Progress.STEPS[at];
			const frame = result.shots[step];
			if (progress === undefined || frame === undefined) throw new Error(`정지 자리 ${at + 1}의 화면이 없다`);
			const screen = codec.decode(frame.png);
			shots.push(new Shot(progress, route, screen));
			if (frame.findings.length > 0) overflows.push(new CanvasOverflow(canvas, progress, screen, frame.findings.map((line) => Detail.of(line))));
			const wrong = frame.misnamed.filter((line) => !told.has(line));
			for (const line of wrong) told.add(line);
			if (wrong.length > 0) misnamed.push(new ObjectsMisnamed(canvas, progress, wrong.map((line) => Detail.of(line))));
		}
	};
	try {
		await draw([[0, new Walked()], [1, new Walked()], [2, new Walked()], [1, new Rewound()], [0, new Rewound()]]);
		await draw([[2, new Jumped()], [0, new Rewound()], [2, new Revisited()], [1, new Returned()]]);
		return new Drawn(canvas, shots, overflows, misnamed);
	} catch (error) {
		return new RenderFailed(canvas, Detail.of(error instanceof Error ? error.message : String(error)));
	}
}
