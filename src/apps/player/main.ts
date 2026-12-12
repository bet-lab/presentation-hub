// 플레이어 문서의 진입점. 부모 창의 load 메시지를 받아 장면을 무대에 올린다. 매체는 허브의 /media/ 에서 받는다.
import { hubMediaResolver, startPlayer } from '../../slices/stage/index.ts';

startPlayer(document.body, window, hubMediaResolver());
