import { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Download,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Menu,
  MessageSquare,
  RefreshCw,
  Users,
  Volume2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportAnalyticsCsv, exportAnalyticsPdf } from '../lib/export';
import { formatBytes } from '../lib/format';
import type { AnalyticsData } from '../types';
import { Avatar } from './Avatar';

interface AnalyticsDashboardProps {
  unreadNotifications: number;
  onToggleMobileNav: () => void;
  onToggleNotifications: () => void;
}

export function AnalyticsDashboard({
  unreadNotifications,
  onToggleMobileNav,
  onToggleNotifications,
}: AnalyticsDashboardProps) {
  const [days, setDays] = useState<7 | 30>(7);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [hoveredHourIdx, setHoveredHourIdx] = useState<number | null>(null);

  async function loadAnalytics(range: 7 | 30) {
    setLoading(true);
    try {
      const res = await apiFetch<AnalyticsData>(`/api/analytics?days=${range}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAnalytics(days);
  }, [days]);

  const series = data?.dailySeries ?? [];
  const maxDailyVal = Math.max(
    ...series.map((d) => Math.max(d.messages, d.voiceMinutes)),
    1
  );

  // SVG Line/Area chart geometry
  const svgW = 680;
  const svgH = 220;
  const padX = 24;
  const padY = 20;
  const plotW = svgW - padX * 2;
  const plotH = svgH - padY * 2;

  const msgPoints = series.map((d, i) => {
    const x = series.length > 1 ? padX + (i / (series.length - 1)) * plotW : padX + plotW / 2;
    const y = padY + plotH - (d.messages / maxDailyVal) * plotH;
    return { x, y, ...d };
  });

  const voicePoints = series.map((d, i) => {
    const x = series.length > 1 ? padX + (i / (series.length - 1)) * plotW : padX + plotW / 2;
    const y = padY + plotH - (d.voiceMinutes / maxDailyVal) * plotH;
    return { x, y, ...d };
  });

  const msgPolyline = msgPoints.map((p) => `${p.x},${p.y}`).join(' ');
  const voicePolyline = voicePoints.map((p) => `${p.x},${p.y}`).join(' ');
  const msgArea =
    msgPoints.length > 0
      ? `${msgPoints[0].x},${padY + plotH} ${msgPolyline} ${msgPoints[msgPoints.length - 1].x},${padY + plotH}`
      : '';

  // Donut distribution
  const totalMsg = data?.summary.totalMessages ?? 0;
  const totalFiles = data?.summary.totalFiles ?? 0;
  const totalVoice = data?.summary.totalVoiceMinutes ?? 0;
  const totalMod = data?.summary.totalModActions ?? 0;
  const grandTotal = Math.max(totalMsg + totalFiles + totalVoice + totalMod, 1);

  const segments = [
    { label: 'Yazılı Mesajlar', value: totalMsg, color: '#4F46E5' },
    { label: 'Sesli Dakika', value: totalVoice, color: '#10B981' },
    { label: 'Dosya Paylaşımı', value: totalFiles, color: '#F59E0B' },
    { label: 'Moderasyon', value: totalMod, color: '#F43F5E' },
  ];

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulativePct = 0;

  const maxHour = Math.max(...(data?.hourlyActivity.map((h) => h.count) ?? [1]), 1);

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-[#0B0D12] overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 shrink-0 px-3 sm:px-6 bg-white dark:bg-[#11141C] border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileNav}
            aria-label="Menüyü Aç"
            className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>
          <BarChart3 className="w-4 h-4 text-indigo-500 shrink-0 hidden sm:block" />
          <h1 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-white truncate">
            Etkileşim ve Analiz Paneli
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0D12]">
            <button
              type="button"
              onClick={() => setDays(7)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                days === 7
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Son 7 Gün
            </button>
            <button
              type="button"
              onClick={() => setDays(30)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                days === 30
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Son 30 Gün
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadAnalytics(days)}
            title="Verileri Yenile"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {data && (
            <>
              <button
                type="button"
                onClick={() => exportAnalyticsCsv(data)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
                <span className="hidden sm:inline">CSV İndir</span>
              </button>
              <button
                type="button"
                onClick={() => exportAnalyticsPdf(data)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">PDF İndir</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleNotifications}
            title="Bildirim Merkezi"
            className="relative p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Bell className="w-4 h-4" />
            {unreadNotifications > 0 && (
              <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-rose-600 text-[9px] font-bold text-white flex items-center justify-center tabular-nums">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 max-w-7xl w-full mx-auto">
        {/* Mobile timeframe + export strip */}
        <div className="sm:hidden flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#11141C]">
            <button
              type="button"
              onClick={() => setDays(7)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                days === 7 ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white' : 'text-slate-500'
              }`}
            >
              7 Gün
            </button>
            <button
              type="button"
              onClick={() => setDays(30)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                days === 30 ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white' : 'text-slate-500'
              }`}
            >
              30 Gün
            </button>
          </div>
          {data && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => exportAnalyticsCsv(data)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => exportAnalyticsPdf(data)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
            </div>
          )}
        </div>

        {loading && !data ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] animate-pulse"
              />
            ))}
          </div>
        ) : data ? (
          <>
            {/* 4 KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Gönderilen Mesajlar</span>
                  <MessageSquare className="w-4 h-4 text-indigo-500" />
                </div>
                <p className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                  {data.summary.totalMessages}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Son {data.rangeDays} gün · Uçtan uca şifreli
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Aktif Kullanıcılar</span>
                  <Users className="w-4 h-4 text-emerald-500" />
                </div>
                <p className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                  {data.summary.activeUsers} / {data.summary.totalRegisteredUsers}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Anlık çevrimiçi: {data.summary.onlineNow} · {data.summary.totalServers} sunucu
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Paylaşılan Dosya Hacmi</span>
                  <HardDrive className="w-4 h-4 text-amber-500" />
                </div>
                <p className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                  {formatBytes(data.summary.totalFileBytes)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {data.summary.totalFiles} dosya · Sınırsız kapasite
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Sesli İletişim Süresi</span>
                  <Volume2 className="w-4 h-4 text-rose-500" />
                </div>
                <p className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                  {data.summary.totalVoiceMinutes} dk
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Moderasyon kaydı: {data.summary.totalModActions} işlem
                </p>
              </div>
            </div>

            {/* Row 2: Daily Trend Line Chart + Interaction Donut */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                      Günlük Mesaj ve Sesli Etkileşim Trendi
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      İndigo: Mesaj Sayısı · Zümrüt: Sesli İletişim (Dakika)
                    </p>
                  </div>
                  {hoveredDayIdx !== null && series[hoveredDayIdx] && (
                    <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {series[hoveredDayIdx].label} · {series[hoveredDayIdx].messages} mesaj ·{' '}
                      {series[hoveredDayIdx].voiceMinutes} dk ses
                    </div>
                  )}
                </div>

                <div className="w-full overflow-x-auto">
                  <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-56 min-w-[480px]">
                    <defs>
                      <linearGradient id="trMsgArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#4F46E5" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>

                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = padY + plotH * (1 - t);
                      return (
                        <line
                          key={t}
                          x1={padX}
                          y1={y}
                          x2={svgW - padX}
                          y2={y}
                          stroke="currentColor"
                          className="text-slate-200 dark:text-slate-800"
                          strokeDasharray="3 3"
                        />
                      );
                    })}

                    {msgArea && <polygon points={msgArea} fill="url(#trMsgArea)" />}
                    {msgPolyline && (
                      <polyline
                        fill="none"
                        stroke="#4F46E5"
                        strokeWidth="2.5"
                        strokeLinejoin="round"
                        points={msgPolyline}
                      />
                    )}
                    {voicePolyline && (
                      <polyline
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="2"
                        strokeDasharray="4 3"
                        strokeLinejoin="round"
                        points={voicePolyline}
                      />
                    )}

                    {msgPoints.map((pt, idx) => (
                      <g
                        key={pt.date}
                        onMouseEnter={() => setHoveredDayIdx(idx)}
                        onMouseLeave={() => setHoveredDayIdx(null)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={hoveredDayIdx === idx ? 5 : 3.5}
                          fill="#4F46E5"
                        />
                        <circle
                          cx={voicePoints[idx].x}
                          cy={voicePoints[idx].y}
                          r={hoveredDayIdx === idx ? 4.5 : 3}
                          fill="#10B981"
                        />
                        {(series.length <= 10 || idx % 4 === 0 || idx === series.length - 1) && (
                          <text
                            x={pt.x}
                            y={svgH - 4}
                            textAnchor="middle"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {pt.label}
                          </text>
                        )}
                      </g>
                    ))}
                  </svg>
                </div>
              </div>

              <div className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] flex flex-col justify-between">
                <div>
                  <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                    Etkileşim Türü Dağılımı
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tüm kanallardaki toplam etkinlik oranı
                  </p>
                </div>

                <div className="my-4 flex items-center justify-center">
                  <svg width="150" height="150" viewBox="0 0 150 150">
                    <circle
                      cx="75"
                      cy="75"
                      r={radius}
                      fill="transparent"
                      stroke="currentColor"
                      strokeWidth="16"
                      className="text-slate-100 dark:text-slate-800"
                    />
                    {segments.map((seg) => {
                      const pct = seg.value / grandTotal;
                      const dash = pct * circumference;
                      const offset = -cumulativePct * circumference;
                      cumulativePct += pct;
                      if (seg.value === 0) return null;
                      return (
                        <circle
                          key={seg.label}
                          cx="75"
                          cy="75"
                          r={radius}
                          fill="transparent"
                          stroke={seg.color}
                          strokeWidth="16"
                          strokeDasharray={`${dash} ${circumference}`}
                          strokeDashoffset={offset}
                          transform="rotate(-90 75 75)"
                        />
                      );
                    })}
                    <text
                      x="75"
                      y="72"
                      textAnchor="middle"
                      className="fill-slate-900 dark:fill-white font-display font-bold text-lg font-mono"
                    >
                      {grandTotal}
                    </text>
                    <text
                      x="75"
                      y="90"
                      textAnchor="middle"
                      className="fill-slate-400 text-[10px]"
                    >
                      Toplam Birim
                    </text>
                  </svg>
                </div>

                <div className="space-y-2">
                  {segments.map((seg) => (
                    <div key={seg.label} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="text-slate-700 dark:text-slate-300">{seg.label}</span>
                      </div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {seg.value} (%{Math.round((seg.value / grandTotal) * 100)})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Row 3: Hourly Peak Activity + Channel Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                      24 Saatlik Yoğunluk Profili
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Günün saatlerine göre toplam olay sayısı
                    </p>
                  </div>
                  {hoveredHourIdx !== null && data.hourlyActivity[hoveredHourIdx] && (
                    <span className="text-xs font-mono tabular-nums text-indigo-500">
                      {data.hourlyActivity[hoveredHourIdx].hour} ·{' '}
                      {data.hourlyActivity[hoveredHourIdx].count} olay
                    </span>
                  )}
                </div>

                <div className="h-44 flex items-end gap-1 pt-4">
                  {data.hourlyActivity.map((h, i) => {
                    const heightPct = Math.max(4, Math.round((h.count / maxHour) * 100));
                    return (
                      <div
                        key={h.hour}
                        onMouseEnter={() => setHoveredHourIdx(i)}
                        onMouseLeave={() => setHoveredHourIdx(null)}
                        className="flex-1 flex flex-col items-center gap-1 h-full justify-end group"
                      >
                        <div
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t-xs transition-colors ${
                            hoveredHourIdx === i
                              ? 'bg-indigo-500'
                              : 'bg-indigo-500/40 dark:bg-indigo-500/50'
                          }`}
                        />
                        {i % 4 === 0 && (
                          <span className="text-[9px] font-mono text-slate-400 tabular-nums">
                            {h.hour.slice(0, 2)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  Kanal Bazlı Aktivite Karşılaştırması
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                  En yüksek etkileşime sahip yazılı ve sesli kanallar
                </p>

                <div className="space-y-3">
                  {data.channelBreakdown.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">
                      Henüz kanal aktivitesi kaydedilmedi.
                    </p>
                  ) : (
                    data.channelBreakdown.slice(0, 5).map((ch) => {
                      const maxCh = Math.max(
                        ...data.channelBreakdown.map((c) => c.messages + c.voiceMinutes),
                        1
                      );
                      const score = ch.messages + ch.voiceMinutes;
                      const pct = Math.max(6, Math.round((score / maxCh) * 100));
                      return (
                        <div key={ch.channelId} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              #{ch.channelName}{' '}
                              <span className="text-slate-400">· {ch.serverName}</span>
                            </span>
                            <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0 ml-2">
                              {ch.messages} msj · {ch.files} dosya · {ch.voiceMinutes} dk
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              style={{ width: `${pct}%` }}
                              className="h-full rounded-full bg-indigo-600"
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Row 4: Top Contributors Table */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  En Aktif Topluluk Katkıcıları
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-[#0B0D12] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-5 font-semibold">Üye</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Mesajlar</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Dosyalar</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Veri Hacmi</th>
                      <th className="py-2.5 px-5 font-semibold text-right">Sesli Süre</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {data.topContributors.map((u) => (
                      <tr key={u.userId} className="hover:bg-slate-50 dark:hover:bg-[#161A24]/50">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-2.5">
                            <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
                            <div>
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {u.displayName}
                              </span>
                              <span className="ml-1.5 text-slate-400">@{u.username}</span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {u.messages}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {u.files}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {formatBytes(u.bytes)}
                        </td>
                        <td className="py-3 px-5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {u.voiceMinutes} dk
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
