// 작업 5가 진짜 빌더로 바꾼다. 지금은 요청 한 줄을 읽고 같은 꼴의 거절 한 줄을 쓰고 끝낸다.
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const lines = createInterface({ input: process.stdin });
await once(lines, 'line');
lines.close();

const reply = {
	ok: false,
	errors: [{ rule: 'not-implemented', scene: null, message: '빌더는 아직 구현되지 않았다' }]
};
process.stdout.write(`${JSON.stringify(reply)}\n`);
