// 매체 검사에 포트를 건 함수. 두 진입점(check-scenes.ts, content-check.ts)이 stage-build 의 본체에 넘긴다.
// 덱이 가리키는 매체는 deck-catalog 가 모으고, 그 매체가 있는지는 media 가 본다. 내용 폴더가 git 워크트리인지는 workspaces 가 읽는다.
import { listDeckMedia } from '../../slices/deck-catalog/index.server.ts';
import { checkDeckMedia } from '../../slices/media/index.server.ts';
import type { MediaCheckJson } from '../../slices/stage-build/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const checkMedia = async (o: { hubRoot: string; contentRoot: string }): Promise<MediaCheckJson> =>
	checkDeckMedia({ ...o, decks: await listDeckMedia({ contentRoot: o.contentRoot }) }, { readCheckout });
