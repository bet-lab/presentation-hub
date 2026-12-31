/** 빌더가 담은 장면 표로 이 문서의 무대 또는 발표자 보기를 시작한다. */
import { readRole } from '../../slices/presenter-link/index.ts';
import { serveBakedFrame, startBakedPresenterView } from '../../slices/presenter-view/index.ts';
import { ownTouchDrags, startBakedPlayer, type BootScenes } from '../../slices/stage/index.ts';
import { linkStage, playback, presenterOptions } from './runtime.ts';

/** 한 HTML의 본 창, 발표자 창, 지금·다음을 그리는 각 틀에서 한 번씩 부른다. */
export function boot(scenes: BootScenes): void {
	ownTouchDrags(document);
	startBakedPlayer(document.body, window, scenes, {
		...playback,
		role: readRole(window.location.hash),
		linkStage,
		showPresenter: (data) => startBakedPresenterView(document.body, window, data, presenterOptions),
		serveFrame: (deck) => serveBakedFrame(window, deck)
	});
}
