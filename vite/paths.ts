import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// 허브 리포의 뿌리. 심볼릭 링크를 푼 실제 경로다.
export const HUB_ROOT: string = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
