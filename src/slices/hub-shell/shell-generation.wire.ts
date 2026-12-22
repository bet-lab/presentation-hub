// 경계. 허브 틀이 레이아웃에서 받는 지금 세대의 값. 그 세대를 만들 때 테마 정적 검사에 걸린 것과 장면 id 다.
// 레이아웃이 지금 세대에서 읽어 넘기고, 페이지 화면이 새 세대 알림에 레이아웃을 다시 읽으면 함께 새로워진다.
import * as v from 'valibot';
import { ViewQuery } from './view-query.values.ts';

/** 걸린 테마 하나. rule 은 검사 규칙의 이름, message 는 사람이 읽는 글이다 */
export type ShellThemeErrorJson = { theme: string; rule: string; message: string };

/** 틀이 받는 지금 세대의 값. 세대가 없으면 둘 다 비어 있다 */
export type ShellGenerationJson = { themeErrors: ShellThemeErrorJson[]; scenes: string[] };

/** 명령 팔레트의 장면 한 줄. search 는 장면 화면에서 그 장면을 고르는 물음(? 뒤)이다 */
export type PaletteSceneJson = { id: string; search: `?${string}` };

/** 장면 화면이 고른 장면을 읽는 보기 상태의 이름. 장면 화면이 같은 이름을 읽는다 */
const SCENE_VIEW = 'scene';

/** 팔레트의 장면 묶음. 받은 차례 그대로다 */
export function paletteScenesOf(generation: ShellGenerationJson): PaletteSceneJson[] {
	return generation.scenes.flatMap((id) => {
		const search = ViewQuery.of('').with(SCENE_VIEW, id).search;
		return search === '' ? [] : [{ id, search }];
	});
}

/** 읽기를 마친 뒤의 null id는 성공한 세대가 없다는 뜻이다. 대기 중인 응답은 별도로 둔다. */
export type GenerationSummary = ShellGenerationJson & { id: string | null };
export type LayoutGeneration = GenerationSummary
	| { id: null; pending: Promise<GenerationSummary | null> }
	| { id: null; starting: true };

/** 미리 읽은 페이지 자료에서 세대만 받는다. 세대가 없는 정상 응답과 잘못된 답을 구별한다. */
export function readGeneration(data: unknown): GenerationSummary | null {
	const parsed = v.safeParse(v.object({
		generation: v.object({
			id: v.nullable(v.string()),
			scenes: v.array(v.string()),
			themeErrors: v.array(v.object({ theme: v.string(), rule: v.string(), message: v.string() }))
		})
	}), data);
	return parsed.success ? parsed.output.generation : null;
}
