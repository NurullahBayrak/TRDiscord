import JSZip from 'jszip';

export async function downloadProjectZip(): Promise<void> {
  // 1. When hosted by the preview server, fetch the pre-built static site archive
  try {
    if (window.location.protocol.startsWith('http')) {
      const res = await fetch('/api/export-zip', {
        method: 'GET',
        cache: 'no-store',
      });
      if (res.ok) {
        const buffer = await res.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.length >= 22 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
          triggerBlobDownload(new Blob([bytes], { type: 'application/zip' }), 'trdiscord-site.zip');
          return;
        }
      }
    }
  } catch {
    // Fall back to pure client-side self-packaging when running offline or via file://
  }

  // 2. Client-side static HTML snapshot ZIP fallback (works offline & via file://)
  const zip = new JSZip();
  const htmlSnapshot = `<!doctype html>\n${document.documentElement.outerHTML}`;
  zip.file('index.html', htmlSnapshot, { createFolders: false });
  zip.file(
    'OKU_BENI.txt',
    [
      'TRDiscord — Tam Statik Web Sitesi Paketi',
      '=========================================',
      '',
      'Nasil Acilir?',
      '1. Bu ZIP dosyasini bir klasore cikartin (Tumunu Ayikla).',
      '2. Klasor icindeki "index.html" dosyasina cift tiklayin.',
      '3. Herhangi bir kurulum, Node.js veya sunucu gerekmez.',
      '',
      'Not: Tum verileriniz ve yuklediginiz dosyalar tarayicinizda',
      'IndexedDB ve localStorage uzerinde guvenle saklanir.',
    ].join('\r\n'),
    { createFolders: false }
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    platform: 'DOS',
  });
  triggerBlobDownload(blob, 'trdiscord-site.zip');
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}
