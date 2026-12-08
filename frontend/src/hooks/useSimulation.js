import { useEffect, useRef, useState } from 'react';
import { uploadTotals } from '@/api/expense/expense-service.js';
import { ALL_DRAFTS, draftStore, reviveAmounts } from '@/api/tax/services.js';
import {
  cardTotalsByMethod,
  fetchCardTotals,
  homelessHeadToInput,
  simulate,
} from '@/api/simulation/prediction-service.js';
import { memberApi } from '@/api/member/member-api.js';
import { fetchIncome, incomeDiffFromResult, incomeToInput } from '@/api/tax/income-service.js';
import { SIM_COMPARE, SIM_INPUT } from '@/routes/paths.js';

// [추가 12/08 · 이우진 · 라우터 ②] App.jsx 에 흩어져 있던 조건 변경 시뮬레이션을 한 묶음으로
// - 상태: 출발값 · 기준 입력 · 기준 결과 · 시뮬레이션 결과 · 카드 합계 · 거래 · 업로드 (예전 App 상태 9개)
// - 시작(startSim) · 계산(run) · 새로고침 때 되살리기 · 임시 보관
// - 일반/시뮬레이션 구분은 mode 상태 대신 주소: /simulation/input · /simulation/compare
// 원본 소득 · 지출은 덮어쓰지 않아요 (실제 입력을 복사해 가상 조건을 만듦)
//
// page: 지금 화면 이름 · data: 지금 입력값 · calcResult: 서버 계산 결과(기준 결과 후보)
// go: 화면 이동 · notify: 토스트 · onStart: 정보 입력 폼을 새로 그리게 하는 함수(formSeed)
export function useSimulation({
  session,
  page,
  data,
  calcResult,
  transactions,
  upload,
  go,
  notify,
  onStart,
}) {
  const [simulation, setSimulation] = useState(null); // 바꾼 조건(시뮬레이션 입력값)
  const [compareBase, setCompareBase] = useState(null); // 시작할 때의 입력값 (비교 기준)
  const [baseResult, setBaseResult] = useState(null); // 시작할 때의 서버 계산 결과
  const [simResult, setSimResult] = useState(null); // 시뮬레이션 API 결과 · 없으면 비교 화면은 안내
  const [simTx, setSimTx] = useState([]);
  const [simUpload, setSimUpload] = useState(null);
  // 시뮬레이션 출발 카드 사용액 = 서버 합계 {rows, byMethod} (TT-118)
  // undefined: 서버 기준 결과 없음 · null: 불러오기 실패 → 계산할 때 다시 불러옴
  const [simCard, setSimCard] = useState(undefined);
  const running = useRef(false); // 계산 버튼 연타로 같은 요청이 여러 번 가는 것 방지

  // 계정이 바뀌면 비우고, 새로고침이면 임시 보관한 시뮬레이션을 되살림
  // [12/03 고은] 입력 중 새로고침 → 그대로 이어서 (모르고 계산하면 원래 정보를 덮어쓸 수 있었음)
  // [추가 12/08 · 라우터 ②] 비교 화면에서 새로고침해도 비교 결과 유지 (예전: 「비교할 결과가 없어요」)
  useEffect(() => {
    setSimulation(null);
    setCompareBase(null);
    setBaseResult(null);
    setSimResult(null);
    setSimTx([]);
    setSimUpload(null);
    setSimCard(undefined);
    if (!session) return;
    const saved =
      page === SIM_INPUT
        ? draftStore.load('sim', session.id)
        : page === SIM_COMPARE
          ? draftStore.load('compare', session.id)
          : null;
    if (!saved) return;
    setSimulation(reviveAmounts(saved.simulation));
    setCompareBase(reviveAmounts(saved.compareBase));
    setBaseResult(saved.baseResult);
    setSimCard(saved.simCard);
    setSimTx(saved.simTx ?? []);
    setSimUpload(saved.simUpload ?? null);
    setSimResult(saved.simResult ?? null);
  }, [session?.id]);

  // [12/03 고은] 시뮬레이션 입력 화면에 있는 동안 출발값을 임시 보관 (바꾸는 중인 값은 TaxInfoForm이 보관)
  useEffect(() => {
    if (page !== SIM_INPUT || !simulation || !session) return;
    const base = { simulation, compareBase, baseResult, simCard };
    if (!draftStore.save('sim', session.id, { ...base, simTx, simUpload }))
      draftStore.save('sim', session.id, { ...base, simTx: [], simUpload: null });
  }, [page, simulation, compareBase, baseResult, simCard, simTx, simUpload]);

  // [추가 12/08 · 라우터 ②] 비교 화면에 있는 동안 비교에 필요한 값만 임시 보관 (새로고침 대비)
  // 거래 목록은 크고 비교 화면에 필요 없어서 빼요
  useEffect(() => {
    if (page !== SIM_COMPARE || !simResult || !baseResult || !session) return;
    draftStore.save('compare', session.id, {
      simulation,
      compareBase,
      baseResult,
      simResult,
      simCard,
    });
  }, [page, simulation, compareBase, baseResult, simResult, simCard]);

  // 출발값은 서버에 저장된 소득(기준 결과를 계산한 값)으로 맞춰요. 브라우저 입력값은 다른 브라우저 ·
  // 시크릿 창 · 저장 삭제 때 비어 있어서, 바꾸지 않은 칸까지 기준과 달라지는 것을 막아요.
  // 소득이 없거나(NOT_FOUND) 서버에 연결할 수 없으면 브라우저 입력값 그대로 시작해요.
  async function start() {
    let begin = data;
    let saved = null;
    try {
      saved = await fetchIncome(data.taxYear);
      begin = { ...data, ...incomeToInput(saved) };
    } catch {
      // 서버 소득이 없으면 브라우저 입력값으로 시작
    }
    // [12/03 우진] 저장한 소득이 마지막 계산과 다르면 시작하지 않고 다시 계산 안내
    // 이유: 2단계에서 소득만 저장(PR #99)하고 계산하지 않으면 출발값과 기준 결과가 달라
    //   「변경한 조건 없음」인데도 환급액이 달라 보였음 (예: 1,000,000 → 803,701)
    const base = calcResult && calcResult.taxYear === data.taxYear ? calcResult : null;
    const changed = saved && base ? incomeDiffFromResult(saved, base) : [];
    if (changed.length) {
      notify(
        `저장한 소득(${changed.join(' · ')})이 마지막 계산 결과와 달라요. 정보 입력에서 다시 계산한 뒤 시뮬레이션을 시작해 주세요.`,
      );
      return;
    }
    // [11/27 · TT-188] 무주택 세대주 여부도 서버 회원정보(마이페이지 저장값)에서 출발
    // 이유: 실제 계산은 MEMBER 값을 쓰는데 시뮬레이션은 화면 값만 써서, 마이페이지에 「예」로 저장해도
    //   시뮬레이션에서는 주택청약 · 월세 공제가 빠진 채 계산됐음
    try {
      const profile = await memberApi.getMyProfile();
      begin = { ...begin, ...homelessHeadToInput(profile?.homelessHeadYn) };
    } catch {
      // 회원정보를 못 불러오면 브라우저 입력값으로 시작
    }
    // 카드 사용액도 기준 계산과 같은 서버 합계에서 출발 (브라우저 거래 목록은 다른 PC · 새 브라우저에서 비어 있음)
    // 서버 기준 결과가 있을 때만
    let card;
    if (base) {
      try {
        const rows = await fetchCardTotals(data.taxYear);
        card = { rows, byMethod: cardTotalsByMethod(rows) };
        begin = { ...begin, ...card.byMethod };
      } catch {
        card = null; // 계산할 때 다시 불러와요 (그때도 실패하면 계산하지 않음)
      }
    }
    setSimCard(card);
    setCompareBase(structuredClone(begin));
    // 기준 결과 = 지금 대시보드에 보이는 서버 계산 결과 (없으면 null → 계산할 때 안내)
    setBaseResult(base);
    setSimResult(null);
    setSimTx(transactions.map((t) => ({ ...t })));
    setSimUpload(upload ? { ...upload } : null);
    setSimulation({ ...begin });
    draftStore.clear(session?.id, ALL_DRAFTS); // [12/03 고은] 새 시뮬레이션은 이전 임시 보관 없이 시작 (이전 비교 결과 포함)
    onStart();
    go(SIM_INPUT);
  }

  // 비교 화면 「다시 조건 수정」 · 지금 바꾼 조건 그대로 입력 화면으로
  function editAgain() {
    onStart();
    go(SIM_INPUT);
  }

  // 바꾼 조건 전부를 시뮬레이션 API(POST)로 보내 다시 계산 → 비교 화면
  // 입력 오류 · 기준 결과 없음 · 서버 연결 실패는 입력 화면에 그대로 머물러요 (입력값 유지)
  async function run(input, tx, meta) {
    if (running.current) return;
    const d = { ...input, ...uploadTotals(tx, input.taxYear) };
    // 기준 결과가 없으면(서버 계산 전 · 저장 꺼짐) 서버 시뮬레이션을 할 수 없어요 → 안내만
    const baseId = baseResult?.predictionId;
    if (!Number.isInteger(baseId) || baseResult.taxYear !== d.taxYear) {
      notify(
        baseResult && baseResult.taxYear !== d.taxYear
          ? '귀속 연도는 기존 결과와 같아야 비교할 수 있어요.'
          : '먼저 기존 정보로 계산해 주세요. 비교할 기준 결과가 없어요.',
      );
      return;
    }
    running.current = true;
    let server;
    try {
      let card = simCard;
      if (!card) {
        const rows = await fetchCardTotals(d.taxYear);
        card = { rows, byMethod: cardTotalsByMethod(rows) };
        setSimCard(card);
      }
      Object.assign(d, card.byMethod); // 비교 화면 합계도 서버 기준
      server = await simulate(d, card.rows, baseId);
    } catch (error) {
      notify(error.message);
      return;
    } finally {
      running.current = false;
    }
    setSimResult(server);
    setSimulation(d);
    setSimTx(tx);
    setSimUpload(meta);
    go(SIM_COMPARE);
    notify(
      server.predictionId
        ? '바꾼 조건으로 계산하고 시나리오로 저장했어요. 원본 정보는 그대로예요.'
        : '바꾼 조건으로 계산했어요. (이번 결과는 시나리오로 저장되지 않았어요)', // [12/03 이우진 · TT-227]
    );
  }

  const sim = simulation || data;
  return {
    sim, // 시뮬레이션 입력값 (시작 전이면 지금 입력값)
    baseData: compareBase || data, // 비교 기준 입력값
    baseResult,
    simResult,
    simTx,
    simUpload,
    simCard,
    // 비교 화면: 서버 시뮬레이션 결과와 기준 결과가 둘 다 있을 때만 보여 줘요
    ready: Boolean(simResult && baseResult),
    start,
    editAgain,
    run,
  };
}
