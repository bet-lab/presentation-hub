// 빌더 프로세스의 진입점. 요청 한 줄을 읽어 세대를 빌드하고 결과 한 줄을 쓴다. 어느 뿌리를 훑을지는 요청이 정한다.
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { builderMain } from '../../slices/stage-build/index.server.ts';

await builderMain(process.stdin, process.stdout, scanScenes);
