import { jsPDF } from 'jspdf';
import type { AnalyticsData } from '../types';
import { formatBytes } from './format';

export function exportAnalyticsCsv(data: AnalyticsData): void {
  const lines: string[] = [];
  lines.push('TRDiscord Etkilesim ve Analiz Raporu');
  lines.push(`Donem;Son ${data.rangeDays} Gun`);
  lines.push(`Olusturma Tarihi;${new Date().toLocaleString('tr-TR')}`);
  lines.push('');
  lines.push('Ozet Metrikler;Deger');
  lines.push(`Toplam Mesaj;${data.summary.totalMessages}`);
  lines.push(`Paylasilan Dosya;${data.summary.totalFiles}`);
  lines.push(`Toplam Dosya Hacmi;${formatBytes(data.summary.totalFileBytes)}`);
  lines.push(`Sesli Iletisim (Dakika);${data.summary.totalVoiceMinutes}`);
  lines.push(`Aktif Kullanici;${data.summary.activeUsers}`);
  lines.push(`Kayitli Toplam Uye;${data.summary.totalRegisteredUsers}`);
  lines.push(`Moderasyon Islemi;${data.summary.totalModActions}`);
  lines.push('');
  lines.push('Gunluk Trend');
  lines.push('Tarih;Gun;Mesajlar;Dosyalar;Sesli Dakika;Aktif Kullanici');
  for (const d of data.dailySeries) {
    lines.push(`${d.date};${d.label};${d.messages};${d.files};${d.voiceMinutes};${d.activeUsers}`);
  }
  lines.push('');
  lines.push('En Aktif Kanallar');
  lines.push('Sunucu;Kanal;Mesajlar;Dosyalar;Sesli Dakika');
  for (const c of data.channelBreakdown) {
    lines.push(`${c.serverName};#${c.channelName};${c.messages};${c.files};${c.voiceMinutes}`);
  }
  lines.push('');
  lines.push('En Aktif Kullanicilar');
  lines.push('Ad Soyad;Kullanici Adi;Mesajlar;Dosyalar;Veri Hacmi;Sesli Dakika');
  for (const u of data.topContributors) {
    lines.push(`${u.displayName};@${u.username};${u.messages};${u.files};${formatBytes(u.bytes)};${u.voiceMinutes}`);
  }

  const csvContent = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `trdiscord-analiz-${data.rangeDays}gun.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportAnalyticsPdf(data: AnalyticsData): void {
  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Clean crisp white editorial report canvas (supports all Turkish Unicode characters natively)
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Top Header Band
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, width, 148);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 34px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('TRDiscord Analiz ve Etkileşim Raporu', 64, 72);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '400 18px "DM Sans", sans-serif';
  ctx.fillText(
    `Dönem: Son ${data.rangeDays} Gün   ·   Rapor Tarihi: ${new Date().toLocaleString('tr-TR')}`,
    64,
    112
  );

  // KPI Grid (4 boxes)
  const kpis = [
    { label: 'Toplam Mesaj', value: String(data.summary.totalMessages) },
    { label: 'Aktif Kullanıcı', value: `${data.summary.activeUsers} / ${data.summary.totalRegisteredUsers}` },
    { label: 'Dosya Hacmi', value: `${data.summary.totalFiles} (${formatBytes(data.summary.totalFileBytes)})` },
    { label: 'Sesli İletişim', value: `${data.summary.totalVoiceMinutes} dk` },
  ];

  const boxW = 262;
  const startX = 64;
  const kpiY = 188;
  kpis.forEach((k, i) => {
    const x = startX + i * (boxW + 21);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(x, kpiY, boxW, 112);
    ctx.strokeRect(x, kpiY, boxW, 112);

    ctx.fillStyle = '#64748B';
    ctx.font = '500 16px "DM Sans", sans-serif';
    ctx.fillText(k.label, x + 20, kpiY + 38);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(k.value, x + 20, kpiY + 82);
  });

  // Daily Bar Chart Section
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Günlük Mesaj ve Etkileşim Trendi', 64, 360);

  const chartX = 64;
  const chartY = 390;
  const chartW = width - 128;
  const chartH = 260;

  ctx.strokeStyle = '#E2E8F0';
  ctx.strokeRect(chartX, chartY, chartW, chartH);

  const slice = data.dailySeries.slice(-14);
  const maxMsg = Math.max(...slice.map((d) => d.messages), 1);
  const colW = (chartW - 64) / Math.max(slice.length, 1);

  slice.forEach((d, idx) => {
    const barH = Math.max(6, Math.round((d.messages / maxMsg) * (chartH - 70)));
    const bx = chartX + 32 + idx * colW + colW * 0.2;
    const bw = Math.max(12, colW * 0.6);
    const by = chartY + chartH - 38 - barH;

    ctx.fillStyle = '#4F46E5';
    ctx.fillRect(bx, by, bw, barH);

    ctx.fillStyle = '#475569';
    ctx.font = '500 12px "DM Sans", sans-serif';
    ctx.fillText(d.label, bx, chartY + chartH - 14);

    ctx.fillStyle = '#0F172A';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillText(String(d.messages), bx, by - 8);
  });

  // Channel Breakdown Table
  let curY = 710;
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Kanal Etkileşim Dağılımı', 64, curY);
  curY += 24;

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(64, curY, width - 128, 42);
  ctx.fillStyle = '#334155';
  ctx.font = '600 15px "DM Sans", sans-serif';
  ctx.fillText('Sunucu', 84, curY + 27);
  ctx.fillText('Kanal', 360, curY + 27);
  ctx.fillText('Mesaj', 700, curY + 27);
  ctx.fillText('Dosya', 860, curY + 27);
  ctx.fillText('Sesli (dk)', 1020, curY + 27);
  curY += 42;

  data.channelBreakdown.slice(0, 7).forEach((ch, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(64, curY, width - 128, 40);
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = '400 15px "DM Sans", sans-serif';
    ctx.fillText(ch.serverName.slice(0, 26), 84, curY + 26);
    ctx.fillText(`#${ch.channelName}`, 360, curY + 26);
    ctx.font = '500 15px "JetBrains Mono", monospace';
    ctx.fillText(String(ch.messages), 700, curY + 26);
    ctx.fillText(String(ch.files), 860, curY + 26);
    ctx.fillText(String(ch.voiceMinutes), 1020, curY + 26);
    curY += 40;
  });

  // Top Contributors Table
  curY += 48;
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('En Aktif Topluluk Katkıcıları', 64, curY);
  curY += 24;

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(64, curY, width - 128, 42);
  ctx.fillStyle = '#334155';
  ctx.font = '600 15px "DM Sans", sans-serif';
  ctx.fillText('Üye', 84, curY + 27);
  ctx.fillText('Kullanıcı Adı', 360, curY + 27);
  ctx.fillText('Mesaj', 650, curY + 27);
  ctx.fillText('Dosya', 810, curY + 27);
  ctx.fillText('Sesli (dk)', 1000, curY + 27);
  curY += 42;

  data.topContributors.slice(0, 8).forEach((u, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(64, curY, width - 128, 40);
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = '400 15px "DM Sans", sans-serif';
    ctx.fillText(u.displayName.slice(0, 24), 84, curY + 26);
    ctx.fillStyle = '#64748B';
    ctx.fillText(`@${u.username}`, 360, curY + 26);
    ctx.fillStyle = '#0F172A';
    ctx.font = '500 15px "JetBrains Mono", monospace';
    ctx.fillText(String(u.messages), 650, curY + 26);
    ctx.fillText(String(u.files), 810, curY + 26);
    ctx.fillText(String(u.voiceMinutes), 1000, curY + 26);
    curY += 40;
  });

  // Footer
  ctx.fillStyle = '#94A3B8';
  ctx.font = '400 13px "DM Sans", sans-serif';
  ctx.fillText('TRDiscord · Uçtan Uca Şifreli Topluluk Platformu Analiz Çıktısı', 64, height - 42);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const imgData = canvas.toDataURL('image/png');
  doc.addImage(imgData, 'PNG', 0, 0, 595.28, 841.89);
  doc.save(`trdiscord-analiz-${data.rangeDays}gun.pdf`);
}
