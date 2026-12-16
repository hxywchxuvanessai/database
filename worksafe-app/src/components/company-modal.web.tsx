import { useEffect } from 'react';

import { C } from '../../constants/theme';

// 點「完整裁罰紀錄與 AI 分析」時的彈出視窗：背景變暗，中間顯示公司頁（不含地圖）。
export default function CompanyModal({ name, onClose }: { name: string; onClose: () => void }) {
  useEffect(() => {
    if (!name) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [name, onClose]);

  if (!name) return null;
  return (
    <div
      role="presentation"
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(73, 74, 115, 0.55)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${name} 的完整裁罰紀錄與 AI 分析`}
        onClick={event => event.stopPropagation()}
        style={{
          position: 'relative', // 電腦約佔畫面 8 成；手機改成幾乎全螢幕，避免太窄
          width: 'min(1200px, max(78vw, min(94vw, 640px)))', height: 'max(80vh, min(92dvh, 760px))',
          background: C.paper, borderRadius: 28, border: `4px solid ${C.ink}`, overflow: 'hidden', boxSizing: 'border-box',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="關閉"
          style={{
            position: 'absolute', top: 12, right: 14, zIndex: 1, border: `2px solid ${C.ink}`, background: C.ink,
            borderRadius: 999, padding: '7px 18px', fontSize: 14, fontWeight: 900, color: C.paper, cursor: 'pointer',
            fontFamily: "'Noto Sans TC', sans-serif",
          }}
        >
          關閉
        </button>
        <iframe
          title={`${name} 的完整裁罰紀錄與 AI 分析`}
          src={'/company?embed=1&name=' + encodeURIComponent(name)}
          style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
        />
      </div>
    </div>
  );
}
