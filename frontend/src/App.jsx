import { uploadTotals } from '@/api/expense/expense-service.js';
import { migrateCalculationHistory } from '@/api/tax/calculation-contract.js';
// [수정 12/08 · 이우진 · TT-248] 해시 라우팅(useHashRouting) → react-router-dom (주소 /dashboard 등)
// [수정 12/08 · 이우진 · 라우터 ②] 화면 고르기를 page === … 조건 나열 → <Routes> · 로그인 보호도 라우트로
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { SIM_COMPARE, SIM_INPUT, legacyHashPath, pageFromPath, pathOf } from '@/routes/paths.js';
import React from 'react';
import { useState, useEffect, useRef } from 'react';
// [수정 12/03 고은] draftStore 추가 (새로고침해도 입력 · 시뮬레이션 유지)
import {
  ALL_DRAFTS,
  initial,
  normalizeTaxData,
  userService,
  draftStore,
} from '@/api/tax/services.js';
import { saveAndCalculate } from '@/api/tax/calculation-service.js';
import { AUTH_EXPIRED_EVENT } from '@/api/common/api-client.js';
import { accountService, newPrototypeId } from '@/api/member/account-service.js';
import { useNotifications } from '@/hooks/useNotifications.js';
import { useSimulation } from '@/hooks/useSimulation.js';
import ResultRoute, { NeedResult } from '@/routes/ResultRoute.jsx';
import { CheckCircle2, X } from 'lucide-react';
import AdminPage from '@/pages/admin/AdminPage.jsx';
import SupportPage from '@/pages/support/SupportPage.jsx';
import ProfilePage from '@/pages/profile/ProfilePage.jsx';
import StatisticsPage from '@/pages/statistics/StatisticsPage.jsx';
import BenefitsPage from '@/pages/tax/BenefitsPage.jsx';
import SimulationPage from '@/pages/simulation/SimulationPage.jsx';
import DashboardPage from '@/pages/dashboard/DashboardPage.jsx';
import TaxInputPage from '@/pages/tax/TaxInputPage.jsx';
import Topbar from '@/components/layout/Topbar.jsx';
import Sidebar from '@/components/layout/Sidebar.jsx';
import AuthPage from '@/pages/auth/AuthPage.jsx';
import HomePage from '@/pages/home/HomePage.jsx';
import PublicHeader from '@/components/layout/PublicHeader.jsx';
import FaqLayout from '@/components/chatbot/FaqLayout.jsx';

// 로그인 전에 볼 수 있는 화면 (비회원은 회원가입, 비로그인 회원은 로그인만 · 홈은 소개 화면)
// [추가 11/23] 체험판 삭제 · 이유: 로그인하지 않으면 이 목록 밖의 화면(대시보드 등)은 로그인 화면으로 보내요
const PUBLIC_PAGES = ['home', 'login', 'signup', 'reset'];
// 입력 화면 (벗어나면 임시 보관을 지움)
const INPUT_PAGES = ['input', SIM_INPUT];

// 공통 상태와 기존 이벤트 처리 흐름을 유지하는 앱 조정자입니다.
// [수정 11/23] 체험판 기능 삭제 · 이유: 팀 결정(체험판 기능 자체를 삭제)
//   - 로그인하지 않으면 홈 · 로그인 · 회원가입만 볼 수 있어요 (RequireLogin)
//   - 서버 연결 실패 때 보여 주던 체험용 계산(taxService · canUseDemo) 삭제 → 오류 안내 후 입력 화면에 머물러요
//   - 서버 계산 결과가 없으면 대시보드 · 통계 · 비교 화면 대신 「먼저 계산해 주세요」 안내(NeedResult)
//   - 브라우저에만 저장하던 문의 · 관리자 · 시나리오 저장(inquiryService · recordAccess · saved 등) 삭제
// [수정 12/08 · 이우진 · 라우터 ②] App.jsx 가볍게 (강사님 12/03 「App.jsx가 비대함」)
//   - 서버 알림 → hooks/useNotifications.js · 조건 변경 시뮬레이션 → hooks/useSimulation.js
//   - 대시보드 · 통계 결과 불러오기 → routes/ResultRoute.jsx
//   - 일반/시뮬레이션 구분: mode 상태 → 주소 (/input · /simulation/input · /simulation/compare)
export default function App() {
  // [수정 12/08 · TT-248] 지금 화면(page)은 상태가 아니라 주소에서 읽음 (/dashboard → 'dashboard' · / → 'home')
  // 이름을 routeLocation 으로: 아래 코드가 쓰는 브라우저 전역 location 과 헷갈리지 않게
  const routeLocation = useLocation();
  const navigate = useNavigate();
  const page = pageFromPath(routeLocation.pathname);
  const [draftTaxYear, setDraftTaxYear] = useState(null);
  const [data, setData] = useState(initial);
  const [transactions, setTransactions] = useState([]);
  const [toast, setToast] = useState('');
  const [mobile, setMobile] = useState(false);
  // [수정 11/23] 처음 화면을 그릴 때부터 로그인 상태를 알아야 로그인 검사가 맞게 돼요 (전에는 null로 시작)
  const [session, setSession] = useState(() => accountService.current());
  const admin = session?.role === 'ADMIN';
  const [upload, setUpload] = useState(null);
  const [histories, setHistories] = useState([]);
  const [notification, setNotification] = useState(false);
  const [profileTab, setProfileTab] = useState('개인정보');
  const [search, setSearch] = useState('');
  const [faq, setFaq] = useState(0);
  const [supportTab, setSupportTab] = useState('자주 묻는 질문');
  const [formSeed, setFormSeed] = useState(0);
  // 서버(계산 API) 계산 결과 · 없으면 대시보드는 「먼저 계산해 주세요」 안내를 보여 줘요
  const [calcResult, setCalcResult] = useState(null);
  const calculating = useRef(false); // 계산 버튼 연타로 같은 요청이 여러 번 가는 것 방지
  useEffect(() => setDraftTaxYear(null), [page, formSeed]);

  const notifications = useNotifications(session, setToast);
  const simulation = useSimulation({
    session,
    page,
    data,
    calcResult,
    transactions,
    upload,
    go,
    notify,
    onStart: () => setFormSeed((s) => s + 1),
  });

  function refreshSession() {
    setSession(accountService.current());
  }
  // 다른 탭의 계정 변경을 감지하고 현재 세션을 동기화합니다.
  useEffect(() => {
    refreshSession();
    const sync = () => refreshSession();
    window.addEventListener('storage', sync);
    // 로그인 토큰이 만료 · 무효(서버 401) → 로그인 화면으로 (api-client.js expireLogin)
    const expired = () => {
      setSession(null);
      navigate(pathOf('login')); // [수정 12/08 · TT-248] location.hash → 주소
      setToast('로그인이 만료되었어요. 다시 로그인해 주세요.');
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, expired);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(AUTH_EXPIRED_EVENT, expired);
    };
  }, []);
  // 로그인한 계정에 해당하는 입력·거래·이력을 불러옵니다.
  // [수정 12/08 · 라우터 ②] 시뮬레이션 비우기 · 되살리기는 useSimulation 으로 옮김
  useEffect(() => {
    const fallback = {
      ...initial,
      ...(session
        ? {
            // [수정 11/29 고은] 로그인 회원이 아직 입력한 적 없으면 총급여 · 기납부세액은 빈칸(NaN)으로 시작
            // 이유: initial의 예시값(36,000,000 · 1,523,000)이 내 값처럼 미리 채워져 있었음
            //   → 정보 입력 화면에서는 예시 문구(placeholder)만 보이고, 비어 있으면 다음 단계로 못 넘어감
            //   (initial 자체는 그대로 둠: 화면 테스트가 예시값이 채워진 데이터로 계산을 확인함)
            salary: NaN,
            paid: NaN,
            name: session.username || '사용자',
            // 서버 로그인 회원은 이메일 · 생년월일 · 성별이 없음 → 빈 값 (undefined로 두면 화면 계산에서 오류)
            email: session.email || '',
            birth: session.birth || '',
            gender: session.gender || '',
          }
        : {}),
    };
    const loadedRows = userService
      .load('transactions', [])
      .filter((row) => row.source === 'upload');
    const loadedInput = normalizeTaxData(userService.load('data', fallback));
    const loaded = { ...loadedInput, ...uploadTotals(loadedRows, loadedInput.taxYear) };
    setData(
      session
        ? {
            ...loaded,
            name: session.username || '사용자',
            email: session.email || '',
            birth: session.birth || '',
            gender: session.gender || '',
          }
        : loaded,
    );
    setTransactions(
      userService
        .load('transactions', [])
        .filter((t) => t.source === 'upload')
        .map((t) => ({
          ...t,
          category: t.category === '공제 제외' ? '공제 대상 아님' : t.category,
        })),
    );
    setUpload(userService.load('upload', null));
    const loadedHistories = userService.load('histories', []).map(migrateCalculationHistory);
    setHistories(loadedHistories);
    // 마지막 계산이 서버 계산이고 같은 귀속 연도면 그 결과를 이어서 보여 줘요
    const latest = loadedHistories[0];
    setCalcResult(latest?.source === 'API' && latest.taxYear === loaded.taxYear ? latest : null);
  }, [session?.id]);
  // [추가 12/03 고은] 입력 화면을 「직접 벗어나면」 임시 보관을 지움 → 다시 들어오면 지금처럼 새로 시작
  // useRef로 직전 화면을 기억해 두고, 입력 → 다른 화면일 때만 실행 (새로고침은 여기에 해당하지 않음)
  // [수정 12/08 · 라우터 ②] 일반 입력(/input) · 시뮬레이션 입력(/simulation/input) 둘 다
  const previousPage = useRef(page);
  useEffect(() => {
    if (INPUT_PAGES.includes(previousPage.current) && page !== previousPage.current)
      draftStore.clear(session?.id);
    previousPage.current = page;
  }, [page]);
  // [수정 12/08 · TT-248] useHashRouting 이 하던 일 (주소가 바뀌면)
  // - 예전 해시 주소(/#dashboard) · 바뀐 주소(/compare)로 들어오면 새 주소로 바꿈 (즐겨찾기 · 공유한 주소)
  // - /expenses 는 예전처럼 정보 입력(일반 모드)으로
  // - 화면이 바뀌면 휴대폰 메뉴를 닫음
  useEffect(() => {
    const legacy = legacyHashPath(routeLocation.pathname, routeLocation.hash);
    if (legacy) {
      navigate(legacy, { replace: true });
      return;
    }
    if (page === 'expenses') {
      setFormSeed((s) => s + 1);
      navigate(pathOf('input'), { replace: true });
      return;
    }
    setMobile(false);
  }, [routeLocation.pathname, routeLocation.hash]);
  // 일시 안내 메시지를 원본과 같은 시간 후 닫습니다.
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(''), 3500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  // [수정 12/08 · TT-248] 화면 이름으로 이동 (go('dashboard') → /dashboard) · 화면 · 컴포넌트는 지금처럼 go 를 씀
  // 같은 화면이면 주소 기록을 더 쌓지 않음 (뒤로 가기를 두 번 눌러야 하는 것 방지)
  function go(p) {
    if (p === 'expenses') {
      normalInput();
      return;
    }
    if (pathOf(p) !== routeLocation.pathname) navigate(pathOf(p));
    setMobile(false);
    window.scrollTo(0, 0);
  }
  function notify(t) {
    setToast(t);
  }
  // [수정 11/23] 사이드바 · 상단 계정 메뉴가 같이 쓰는 로그아웃
  function logout() {
    draftStore.clear(session?.id, ALL_DRAFTS); // [추가 12/03 고은] 로그아웃하면 임시 보관도 삭제
    accountService.logout();
    setSession(null);
    go('login');
    notify('로그아웃했습니다.');
  }
  function normalInput() {
    draftStore.clear(session?.id); // [추가 12/03 고은] 「정보 입력」을 새로 열면 임시 보관 없이 시작
    setFormSeed((s) => s + 1);
    go('input');
  }
  // 일반 계산: 소득을 서버에 저장(PUT)하고 계산 API(POST)로 계산해요.
  // 서버에 연결할 수 없거나 오류가 나면 안내만 띄우고 입력 화면에 머물러요 (입력값 유지).
  // 시뮬레이션 입력 화면(/simulation/input)이면 useSimulation 이 시뮬레이션 API로 계산해요 (원본 소득 · 지출은 그대로)
  async function calculate(input, tx, meta) {
    if (page === SIM_INPUT) {
      await simulation.run(input, tx, meta);
      return;
    }
    if (calculating.current) return;
    const d = { ...input, ...uploadTotals(tx, input.taxYear) };
    calculating.current = true;
    let server;
    try {
      server = await saveAndCalculate(d);
    } catch (error) {
      // 입력 오류 · 기준값 없음 · 서버 연결 실패는 입력 화면에 그대로 머물러요 (입력값 유지)
      notify(error.message);
      return;
    } finally {
      calculating.current = false;
    }
    setCalcResult(server);
    setTransactions(tx);
    setUpload(meta);
    userService.save('transactions', tx);
    userService.save('upload', meta);
    setData(d);
    userService.save('data', d);
    const next = [
      {
        id: newPrototypeId(),
        date: new Date().toLocaleDateString('ko-KR'),
        data: d,
        ...server,
        source: 'API',
      },
      ...histories,
    ];
    setHistories(next);
    userService.save('histories', next);
    go('dashboard');
    notify('입력 정보를 저장하고 계산을 완료했어요.'); // [수정 12/03 이우진 · TT-227]
  }

  const { sim } = simulation;
  const publicPage = PUBLIC_PAGES.includes(page);
  // 정보 입력 화면 (일반 /input · 시뮬레이션 /simulation/input 이 같은 화면을 모드만 바꿔 씀)
  const inputPage = (mode) => (
    <TaxInputPage
      data={data}
      transactions={transactions}
      mode={mode}
      session={session}
      upload={upload}
      simTx={simulation.simTx}
      simUpload={simulation.simUpload}
      simCardTotals={simulation.simCard?.byMethod ?? null}
      simCardMissing={simulation.simCard === null}
      onTaxYearChange={setDraftTaxYear}
      formSeed={formSeed}
      go={go}
      calculate={calculate}
      sim={sim}
      notify={notify} // [추가 12/03 고은] 금액 상한 안내를 토스트로
    />
  );
  // 로그인 후 화면 틀 (사이드바 · 상단바 · 본문)
  const appShell = (
    <div className="app">
      <Sidebar
        page={page}
        data={data}
        mobile={mobile}
        admin={admin}
        go={go}
        onLogout={logout}
        normalInput={normalInput}
      />
      {mobile && <div className="scrim" onClick={() => setMobile(false)} />}
      <div className="app-main">
        <Topbar
          taxYear={
            page === 'input'
              ? (draftTaxYear ?? data.taxYear)
              : page === SIM_INPUT
                ? (draftTaxYear ?? sim.taxYear)
                : page === SIM_COMPARE
                  ? sim.taxYear
                  : data.taxYear
          }
          page={page}
          data={page === SIM_INPUT ? sim : data}
          mobile={mobile}
          setMobile={setMobile}
          notification={notification}
          alerts={notifications.alerts}
          unreadCount={notifications.unreadCount}
          onReadAlerts={notifications.readAll}
          setNotification={setNotification}
          go={go}
          setSupportTab={setSupportTab}
          onLogout={logout}
        />
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
  // [추가 12/08 · 라우터 ②] 로그인 보호: 로그인 안 했으면 로그인 화면 · 로그인했으면 로그인 · 가입 화면 대신 대시보드
  // replace: 뒤로 가기로 막힌 화면에 다시 오지 않게
  const requireLogin = session ? appShell : <Navigate to={pathOf('login')} replace />;
  const authPage = (name) =>
    session ? (
      <Navigate to={pathOf('dashboard')} replace />
    ) : (
      <AuthPage page={name} setSession={setSession} go={go} notify={notify} />
    );
  // 대시보드 · 통계 (결과가 없으면 안내 · 있으면 화면)
  const resultPage = (render) => (
    <ResultRoute
      calcResult={calcResult}
      setCalcResult={setCalcResult}
      taxYear={data.taxYear}
      normalInput={normalInput}
    >
      {render}
    </ResultRoute>
  );

  return (
    <FaqLayout sessionId={session?.id ?? null} isAuthenticated={Boolean(session) && !publicPage}>
      <Routes>
        {/* 로그인 전 화면 */}
        <Route
          element={
            <>
              {/* [수정 12/03 이우진 · TT-225] 로그인 상태 전달 · 이유: 로그인한 채 홈에 오면 「로그인」 · 「회원가입하고 시작하기」가 그대로 보였음 */}
              <PublicHeader go={go} loggedIn={Boolean(session)} />
              <Outlet />
            </>
          }
        >
          <Route path="/" element={<HomePage go={go} loggedIn={Boolean(session)} />} />
          <Route path="/login" element={authPage('login')} />
          <Route path="/signup" element={authPage('signup')} />
          <Route path="/reset" element={authPage('reset')} />
        </Route>
        {/* 로그인 후 화면 */}
        <Route element={requireLogin}>
          <Route path="/input" element={inputPage('normal')} />
          <Route path={pathOf(SIM_INPUT)} element={inputPage('simulation')} />
          <Route
            path="/dashboard"
            element={resultPage((result, groups) => (
              <DashboardPage
                data={data}
                result={result}
                groupStats={groups}
                transactions={transactions}
                go={go}
                startSim={simulation.start}
                normalInput={normalInput}
              />
            ))}
          />
          <Route
            path="/stats"
            element={resultPage((result, groups) => (
              <StatisticsPage data={data} result={result} groupStats={groups} go={go} />
            ))}
          />
          <Route
            path={pathOf(SIM_COMPARE)}
            element={
              simulation.ready ? (
                <SimulationPage
                  onEdit={simulation.editAgain}
                  go={go}
                  sim={sim}
                  baseData={simulation.baseData}
                  br={simulation.baseResult}
                  sr={simulation.simResult}
                  taxYear={sim.taxYear}
                  basePredictionId={simulation.baseResult.predictionId}
                />
              ) : (
                <NeedResult
                  title="비교할 결과가 없어요"
                  action="조건 변경 시뮬레이션 시작"
                  onAction={simulation.start}
                >
                  조건을 바꿔 계산하면 기존 결과와 비교해 볼 수 있어요.
                </NeedResult>
              )
            }
          />
          <Route
            path="/benefits"
            element={
              <BenefitsPage
                data={data}
                normalInput={normalInput}
                // [추가 11/30 · TT-211] 「자격 정보 수정」 → 마이페이지 개인정보 탭 (판정에 쓰는 값이 저장되는 곳)
                editProfile={() => {
                  setProfileTab('개인정보');
                  go('profile');
                }}
              />
            }
          />
          <Route
            path="/profile"
            element={
              <ProfilePage
                data={data}
                setData={setData}
                session={session}
                setSession={setSession}
                histories={histories}
                profileTab={profileTab}
                setProfileTab={setProfileTab}
                go={go}
                notify={notify}
                normalInput={normalInput}
              />
            }
          />
          <Route
            path="/support"
            element={
              <SupportPage
                search={search}
                setSearch={setSearch}
                faq={faq}
                setFaq={setFaq}
                supportTab={supportTab}
                setSupportTab={setSupportTab}
                notify={notify}
              />
            }
          />
          <Route path="/admin" element={<AdminPage admin={admin} go={go} />} />
          {/* 예전 주소: /compare → /simulation/compare · /expenses 는 위 effect 가 /input 으로 바꿈 */}
          <Route path="/compare" element={<Navigate to={pathOf(SIM_COMPARE)} replace />} />
          <Route path="/expenses" element={null} />
        </Route>
        {/* 없는 주소: 로그인했으면 대시보드 · 아니면 홈 */}
        <Route
          path="*"
          element={<Navigate to={pathOf(session ? 'dashboard' : 'home')} replace />}
        />
      </Routes>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={18} />
          {toast}
          <button onClick={() => setToast('')} aria-label="안내 닫기">
            <X size={14} />
          </button>
        </div>
      )}
    </FaqLayout>
  );
}
