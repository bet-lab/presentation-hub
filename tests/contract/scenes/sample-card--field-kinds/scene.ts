import { beat, boolean, color, defineScene, list, media, number, select, text, variant } from '@presentation-hub/scene-kit';

// 장면 메타 계약 시험의 장면. 칸의 아홉 종류와 선언의 고를 수 있는 열쇠를 모두 쓴다.
// 변형 id(<원본>--<변형 이름>)라서 variantOf 도 적는다. 시험이 이 폴더를 시험용 내용의 scenes/ 로 복사해 빌드한다.
export default defineScene({
	id: 'sample-card--field-kinds',
	version: 2,
	name: '칸의 종류',
	kind: 'continuous',
	props: {
		// 열쇠를 글자 차례가 아닌 차례로 적는다. 메타의 fields 는 선언한 차례를 지킨다
		title: text({ label: '제목', description: '장면 맨 위의 글입니다.' }),
		cover: media({ label: '표지' }),
		texture: media({ label: '텍스처', pixels: true }),
		count: number({ label: '개수', unit: '개', min: 0, max: 12, step: 1 }),
		ratio: number({ label: '비율' }),
		accent: color({ label: '강조색' }),
		align: select({ label: '정렬', options: ['left', 'center', 'right'] }),
		shown: boolean({ label: '보이기', description: '끄면 그림을 숨깁니다.' }),
		bullets: list(text({ label: '항목' }), { description: '위에서부터 보입니다.' }),
		grid: list(list(number({ label: '값', min: -1 }))),
		boxes: list(variant({
			label: '상자', tag: 'kind',
			cases: {
				text: { title: text({ label: '글' }), bold: boolean({ label: '굵게' }), appear: beat({ label: '등장', description: '이때부터 보입니다.' }) },
				video: { src: media({ label: '영상' }) }
			}
		}))
	},
	anchors: ['title', 'cover'],
	beats: [0.25, 0.5, 1],
	beatDur: 600,
	continuable: true,
	variantOf: 'sample-card',
	migrate: (props) => props
});
