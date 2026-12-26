import { describe, expect, it } from 'vitest';
import { sizeOf } from './size.ts';

// 표지 제목의 글자 단계. 네 줄에 들지 않는 제목만 작게 놓는다.

describe('sizeOf', () => {
	it('짧은 제목과 보통 길이의 논문 제목은 같은 크기다', () => {
		expect(sizeOf('작은 규칙이 만드는 무늬')).toBe('short');
		expect(sizeOf('건물 에너지 예측은 용도가 다른 건물에서 배울 수 있다')).toBe('short');
		expect(sizeOf('건물 에너지 예측을 위한 연합 전이학습 기반 개인정보 보호 프레임워크의 설계와 검증')).toBe('short');
		expect(sizeOf('Federated transfer learning for building energy forecasting under limited data')).toBe('short');
	});

	it('네 줄에 들지 않는 제목은 작게 놓는다', () => {
		expect(
			sizeOf('용도와 규모가 다른 건물 150채의 하루 부하를 하루 앞서 예측하기 위한 연합 전이학습 기반 개인정보 보호 프레임워크의 설계와 현장 검증')
		).toBe('long');
	});

	it('줄을 나눈 제목은 가장 긴 줄이 한 줄에 들 크기를 고른다', () => {
		expect(sizeOf('규칙은 짧고\n결과는 길다')).toBe('short');
		expect(sizeOf('냉방 부하 예측\n건물 150채에서 확인한 결과')).toBe('short');
		expect(sizeOf('Federated Transfer Learning for\nBuilding Energy')).toBe('short');
		expect(sizeOf('Federated Transfer Learning for Buildings\nwith Limited Data')).toBe('long');
		expect(sizeOf('냉방 부하 예측\n용도가 다른 건물 150채에서 한 해 동안 확인한 결과')).toBe('long');
	});

	it('빈 제목은 짧은 제목이다', () => {
		expect(sizeOf('')).toBe('short');
	});
});
