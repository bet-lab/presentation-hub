// 설정이 client hooks 를 다른 자리로 옮겼으므로 이 파일은 진입점이 아니다
import { scan } from './slices/a/index.server.ts';

export const handleError = () => scan();
