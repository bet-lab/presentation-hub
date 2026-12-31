/** 허브와 구운 문서가 같은 무대·발표자 보기의 스타일과 재생 포트를 쓴다. */
import './player.css';
import '../../hub-ui/styles/tokens.css';
import './presenter.css';
import './presenter-rehearsal.css';
import './presenter-review.css';
import './presenter-desk.css';
import './presenter-tools.css';
import { initialPlayback, keyCommand, stepPlayback } from '../../slices/playback/index.ts';
import { startPresenterLink, startStageLink } from '../../slices/presenter-link/index.ts';
import type { LinkState, Trace } from '../../slices/presenter-view/index.ts';
import { createDrawing, type LinkSource } from '../../slices/stage/index.ts';
import { ease, expandDeck, moveProgress } from '../../slices/timeline/index.ts';

/** 타임라인과 재생 슬라이스에서 무대가 받는 포트. */
export const playback = { expandDeck, moveProgress, ease, initialPlayback, stepPlayback, keyCommand };

/** 발표자 보기 주소를 따로 주지 않는 구운 덱은 같은 파일을 새 창으로 연다. */
export const linkStage = (source: LinkSource, presenter: string | null = null, input: string | null = null) =>
	startStageLink(window, source, presenter, input);

/** 두 문서가 같은 단축키와 명령, 상태의 형식을 쓴다. */
export const presenterOptions = {
	createDrawing,
	connect: (onState: (state: LinkState) => void, onTrace: (data: Trace) => void) => startPresenterLink(window, { onState, onTrace })
};
