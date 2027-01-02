// 플레이어 문서의 진입점. 문서의 부트 값이 모드를 정한다: 허브 화면의 iframe(embed)은 부모 창의 load·deck 메시지를 받아 장면을
// 무대에 올리고, 발표 주소(present)와 화면을 찍는 문서(capture)는 부트 값의 덱으로 스스로 시작한다. 발표자 보기(presenter)는
// presenter-view 가 그리고 무대는 아무것도 하지 않는다. 매체는 허브의 /media/ 에서 받는다.
// 덱을 펴고 진행도와 이징을 얻는 함수는 timeline 의, 재생의 처음 상태·다음 상태와 키의 사건을 얻는 함수는 playback 의 공개 면에서
// 가져와 무대의 포트로 넘긴다. 주소의 해시(#s=<토큰>&at=<자리>)는 presenter-link 가 읽고 쓴다: 무대가 내는 면과 발표자 보기의 주소를
// 넘기고, 읽은 자리와 자리를 알리는 함수(해시에 적고 발표자 보기에 상태를 보낸다), 발표자 보기를 여는 함수, 발표 시계가 이미 흐른
// 시간을 무대의 시작에 넘긴다. 모드로 가르는 일은 무대와 presenter-view 가 저마다 한다(embed·capture 문서는 해시를 읽지도 적지도
// 않고, presenter-view 는 발표자 보기 문서가 아니면 아무것도 그리지 않는다). 발표자 보기는 presenter-link 의 발표자 보기 쪽을 포트로
// 받아 발표 화면과 잇는다.
import { overflowsInPage, stageGaps } from '../../slices/scene-check/index.ts';
import { offCenter, rememberPresentation, tooClose } from '../../slices/stage-build/index.ts';
import { startPresenterView } from '../../slices/presenter-view/index.ts';
import { hubMediaResolver, ownTouchDrags, requestPins, startPlayer } from '../../slices/stage/index.ts';
import { linkStage, playback, presenterOptions } from './runtime.ts';

ownTouchDrags(document);
const player = startPlayer(document.body, window, { ...playback, checks: { overflowsInPage, stageGaps, offCenter, tooClose }, media: hubMediaResolver() });
const link = linkStage(player.linkSource, player.presenter, player.input);
player.start(link.initialAt, link.publish, link.openPresenter, link.initialElapsedMs, link.relay);
rememberPresentation(player.presenter);
startPresenterView(document.body, window, { ...presenterOptions, requestPins });
