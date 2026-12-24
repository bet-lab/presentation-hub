import { seededRandom } from '@presentation-hub/scene-kit';

// 질문 뒤에서 도는 점들의 자리. 해바라기 씨처럼 이웃한 점이 황금각만큼 돌아 앉아, 가운데에서 풀려 나오는 나선이 저절로 보인다.
// 점은 가운데에서 작고 촘촘하며 바깥으로 갈수록 커지고 성기어진다. 강조색은 그 나선 가운데 한 줄에만 놓아, 흩뿌린 먼지가 아니라
// 한곳에서 풀려 나오는 무늬로 읽힌다.

export type Dot = { x: number; y: number; r: number; tone: number; accent: boolean };

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** 점의 수 */
const COUNT = 1000;
/** 차례에서 거리를 얻는 지수. 0.5면 어디서나 간격이 같고, 클수록 바깥이 성기다 */
const OPENING = 0.6;
/** 강조색 줄. 차례가 21씩 떨어진 점은 이웃해 앉아 나선 한 줄을 이룬다 */
const ARM = { first: 30, step: 21, count: 14 };

/** 가운데를 (0, 0)으로 둔 점의 자리. reach 는 화면의 가장 먼 구석까지의 거리라, 어느 각도로 돌아도 화면이 빈틈없이 찬다 */
export function dotsOf(seed: number, reach: number): Dot[] {
	const turn = seededRandom(seed)() * Math.PI * 2;
	return Array.from({ length: COUNT }, (_, n) => {
		const far = ((n + 0.5) / COUNT) ** OPENING;
		const angle = turn + n * GOLDEN;
		const along = (n - ARM.first) / ARM.step;
		const accent = Number.isInteger(along) && along >= 0 && along < ARM.count;
		return {
			x: Math.cos(angle) * far * reach,
			y: Math.sin(angle) * far * reach,
			r: (1.4 + 3.8 * far) * (accent ? 1.5 : 1),
			tone: 0.65 - 0.3 * far,
			accent
		};
	});
}
