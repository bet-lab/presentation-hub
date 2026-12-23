import { color, defineScene, media, text, variant } from '@presentation-hub/scene-kit';

const picture = (label: string) =>
	variant({
		label,
		description: '두 쪽 모두 ‘없음’이면 글이 한 단계 커집니다.',
		tag: 'kind',
		cases: { none: {}, image: { src: media({ label: '그림' }), alt: text({ label: '대체 글', description: '그림을 볼 수 없을 때 대신 읽는 글입니다.' }) } }
	});

const conclusion = (label: string) => text({ label, description: '이 안을 고르면 얻는 것을 한 줄로 적습니다.' });
const tint = (label: string) => color({ label, description: '이름과 결론의 글자색입니다.' });

export default defineScene({
	id: 'comparison',
	version: 1,
	name: '두 안 비교',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		leftName: text({ label: '왼쪽 이름' }),
		leftText: text({ label: '왼쪽 설명' }),
		leftPicture: picture('왼쪽 그림'),
		leftConclusion: conclusion('왼쪽 결론'),
		leftColor: tint('왼쪽 색'),
		rightName: text({ label: '오른쪽 이름' }),
		rightText: text({ label: '오른쪽 설명' }),
		rightPicture: picture('오른쪽 그림'),
		rightConclusion: conclusion('오른쪽 결론'),
		rightColor: tint('오른쪽 색')
	}
});
