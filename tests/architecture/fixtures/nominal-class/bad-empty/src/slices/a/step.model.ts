export class Next {}

export class Prev {}

// 비공개 멤버가 없어 대입된다
export const wrong: Next = new Prev();
