import { afterAll } from 'vitest';
import { closeAllHubs } from './hub.ts';

// 시험 파일이 끝나면 그 파일이 띄운 허브를 모두 닫는다. 띄우다 제한 시간에 걸려 아무도 닫지 못한 허브도 닫는다.
afterAll(() => closeAllHubs());
