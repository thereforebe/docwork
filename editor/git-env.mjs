// 다른 저장소(임시 저장소·원본 트리)에서 부르는 git의 환경. 훅과 git rebase --exec는 GIT_DIR·GIT_INDEX_FILE을 넘기는데,
// 그대로 물려주면 cwd가 아니라 작업 중인 저장소에 쓴다(2026-12-11 재현: 색인이 바뀌고 커밋이 생겨도 시험은 통과했다).
export const isolatedGit=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('GIT_')));
