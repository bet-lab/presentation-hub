import { defineScene, list, number, text } from '@presentation-hub/scene-kit';

const pick = (label: string, first: string) =>
	number({ label, description: `${first}부터 1, 2, 3으로 셉니다. 0이면 강조하지 않습니다.`, min: 0 });

export default defineScene({
	id: 'table',
	version: 1,
	name: '표',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		columns: list(text({ label: '열 이름' })),
		rows: list(list(text({ label: '칸' })), { description: '행마다 한 줄씩 쓰고, 칸은 열 순서대로 적습니다. 수만 있는 열은 오른쪽에 맞춥니다. 8행 6열까지 읽기 좋습니다.' }),
		focusRow: pick('강조할 행', '열 이름 아래 첫 행'),
		focusColumn: pick('강조할 열', '왼쪽 첫 열'),
		caption: text({ label: '표 설명', description: '표 아래에 작게 놓입니다. 비워 두면 자리를 차지하지 않습니다.' })
	}
});
