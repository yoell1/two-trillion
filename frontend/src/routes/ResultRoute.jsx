import React, { useEffect, useState } from 'react';
import { fetchLatestCalculation } from '@/api/tax/calculation-service.js';
import { fetchGroupStats } from '@/api/statistics/statistics-service.js';

// [추가 11/23] 서버 계산 결과가 없을 때 체험용 계산 대신 보여 주는 안내
// title: 제목 · children: 설명 · action: 버튼 이름 · onAction: 버튼을 누르면 할 일
// [수정 12/08 · 이우진 · 라우터 ②] App.jsx → 여기로 옮김 (비교 화면도 같이 씀)
export function NeedResult({ title, children, action, onAction }) {
  return (
    <section className="card empty" role="status">
      <h2>{title}</h2>
      <p>{children}</p>
      <button className="btn" onClick={onAction}>
        {action}
      </button>
    </section>
  );
}

// [추가 12/08 · 이우진 · 라우터 ②] 대시보드 · 통계 화면 공통: 결과 · 그룹 통계 불러오기를 App.jsx 에서 화면 쪽으로
// - 화면에 들어오면 DB에 저장된 최근 결과를 불러와요 (다른 브라우저에서 계산했거나 브라우저 저장이 지워져도 보이게)
//   [12/08 우진 · TT-237] 브라우저에 남은 결과가 있어도 DB 결과를 먼저 씀 · 같은 결과(predictionId)면 그대로 둬서
//   화면이 다시 그려지지 않게 · 계산한 적이 없거나(NOT_FOUND) 서버에 연결할 수 없으면 지금 결과를 그대로 둠
// - 내가 속한 그룹의 국세통계 평균도 서버에서 불러와요 (F-06-02) · 실패하면 비워 두고 화면이 통계 스냅샷에서 찾음
// - 결과가 없으면 「먼저 계산해 주세요」 안내 (NeedResult)
// calcResult · setCalcResult: App 이 들고 있는 계산 결과 (계산 직후에는 방금 결과를 바로 씀)
// children(result, groups): 결과가 있을 때 그릴 화면
export default function ResultRoute({ calcResult, setCalcResult, taxYear, normalInput, children }) {
  const [groupStats, setGroupStats] = useState(null);

  useEffect(() => {
    let ignore = false;
    fetchLatestCalculation(taxYear)
      .then((latest) => {
        if (ignore || !latest) return;
        setCalcResult((prev) =>
          prev && prev.predictionId && prev.predictionId === latest.predictionId ? prev : latest,
        );
      })
      .catch(() => {});
    fetchGroupStats(taxYear)
      .then((found) => {
        if (!ignore) setGroupStats(found);
      })
      .catch(() => {
        if (!ignore) setGroupStats(null);
      });
    return () => {
      ignore = true;
    };
  }, [taxYear]);

  const result = calcResult && calcResult.taxYear === taxYear ? calcResult : null;
  // 다른 귀속 연도로 받아 둔 그룹 통계는 쓰지 않아요
  const groups = groupStats && groupStats.taxYear === taxYear ? groupStats : null;
  if (!result) {
    return (
      <NeedResult
        title="아직 계산 결과가 없어요"
        action="정보 입력하고 계산하기"
        onAction={normalInput}
      >
        소득과 카드 내역을 입력하고 계산하면 결과를 볼 수 있어요. 이미 계산했다면 잠시 후 결과를
        불러와요.
      </NeedResult>
    );
  }
  return children(result, groups);
}
