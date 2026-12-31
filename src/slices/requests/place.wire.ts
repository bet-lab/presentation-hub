/** 대상을 사람이 부르는 이름과 그림의 자리다. 서버가 요청과 같은 커밋에서 찾아 목록에 함께 싣고, 저장 검사에는 쓰지 않는다. */
import * as v from 'valibot';

const count = v.pipe(v.number(), v.integer(), v.minValue(0));

/** 찾지 못한 칸은 비운다. 화면은 빈 칸을 파일에 적힌 이름으로 채운다. */
export const placeSchema = v.object({
	/** 덱의 제목 */
	deck: v.optional(v.string()),
	/** 구간의 제목, 참고·묶음·테마·장면의 이름 */
	name: v.optional(v.string()),
	/** 덱에서 몇 번째 슬라이드인지. 1부터 센다 */
	number: v.optional(count),
	/** 그 슬라이드의 몇 번째 멈춤점인지. 0은 도착이다 */
	beat: v.optional(count),
	/** 덱 전체에서 몇 번째 자리인지. 0부터 세며 그림의 주소에 쓴다 */
	stop: v.optional(count),
	canvas: v.optional(v.object({ w: v.number(), h: v.number() })),
	/** 표시를 남긴 그림과 대조한 결과다. 이력을 확인할 수 없으면 비운다. */
	samePicture: v.optional(v.boolean()),
	/** 테마의 견본을 적는 말. 한국어면 비운다 */
	lang: v.optional(v.literal('en')),
	/** 참고의 조각 이름 */
	piece: v.optional(v.string()),
	/** 참고를 모을 때 담은 그림 */
	image: v.optional(v.string())
});

export type RequestPlaceJson = v.InferOutput<typeof placeSchema>;
