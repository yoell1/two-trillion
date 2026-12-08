import { useEffect, useState } from 'react';
import {
  notificationFromEvent,
  openNotificationStream,
} from '@/api/notification/notification-stream.js';
import {
  fetchNotifications,
  markNotificationsRead,
  toAlert,
} from '@/api/notification/notification-service.js';

// [추가 12/08 · 이우진 · 라우터 ②] App.jsx 에 있던 서버 알림(SSE · TT-151 · TT-159) 처리를 그대로 옮김
// 로그인한 동안 저장된 목록(최근 20개)을 먼저 불러오고, 그 마지막 번호부터 실시간 연결
// → 그 사이 알림도 놓치지 않음 · 로그아웃 · 계정 바뀜 · 화면 닫힘이면 연결을 끊음
// onMessage: 새 알림이 오면 토스트로 보여 줄 함수
export function useNotifications(session, onMessage) {
  // 서버 알림 목록 · 상단 종 아이콘에서 보여 줘요
  const [alerts, setAlerts] = useState([]);
  // 목록을 불러올 때 서버가 준 안 읽은 개수 (목록 20개 밖의 안 읽은 알림까지 포함 · 열면 0)
  const [baseUnread, setBaseUnread] = useState(0);

  useEffect(() => {
    setAlerts([]); // 계정이 바뀌면 이전 계정 알림은 지움
    setBaseUnread(0);
    if (!session?.server) return undefined; // 로그인 전에는 연결하지 않음
    let alive = true;
    let close = null;
    // 같은 번호가 두 번 오면(목록 · 다시 받은 알림) 하나만
    const addAlert = (a) =>
      setAlerts((prev) => (prev.some((p) => p.id === a.id) ? prev : [a, ...prev].slice(0, 20)));
    const open = (lastEventId) => {
      if (!alive) return;
      close = openNotificationStream({
        lastEventId,
        onEvent: (event, data) => {
          if (event !== 'notification') return;
          const alert = notificationFromEvent(data);
          if (!alert) return;
          onMessage(alert.message);
          addAlert({ ...alert, fresh: true }); // 목록을 불러온 뒤 새로 온 알림 (배지에 더함)
        },
      });
    };
    fetchNotifications()
      .then((list) => {
        if (!alive) return;
        const items = (list?.items ?? []).map(toAlert).filter((a) => a.message);
        setAlerts(items);
        setBaseUnread(Number.isInteger(list?.unreadCount) ? list.unreadCount : 0);
        const ids = items.map((a) => a.id).filter(Number.isInteger);
        open(ids.length ? Math.max(...ids) : undefined);
      })
      .catch(() => open(undefined)); // 목록을 못 불러와도 실시간 알림은 받음
    return () => {
      alive = false;
      close?.();
    };
  }, [session?.id, session?.server]);

  // 종을 열면 화면에서 먼저 읽음 · 서버 요청이 실패해도 화면은 읽음 (다음 목록 불러올 때 다시 안 읽음으로 보일 수 있음)
  function readAll() {
    setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    setBaseUnread(0);
    markNotificationsRead().catch(() => {});
  }

  const unreadCount = baseUnread + alerts.filter((a) => a.fresh && !a.read).length;
  return { alerts, unreadCount, readAll };
}
