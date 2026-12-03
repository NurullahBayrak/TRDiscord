import type { FileAttachment } from '../types';
import {
  getFileBlobFromIdb,
  handleLocalApi,
  uploadFileLocal,
} from './localBackend';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  return handleLocalApi<T>(url, options, memoryToken);
}

export function uploadFileWithProgress(
  file: File,
  opts: { isAvatar?: boolean; serverId?: string; channelId?: string },
  onProgress?: (pct: number) => void
): Promise<FileAttachment & { avatarUrl?: string }> {
  return uploadFileLocal(file, opts, memoryToken, onProgress);
}

export async function downloadProtectedFile(fileId: string, filename: string): Promise<void> {
  const blob = await getFileBlobFromIdb(fileId);
  if (!blob) {
    throw new Error('Dosya tarayıcı deposunda bulunamadı.');
  }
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

export async function fetchProtectedBlobUrl(fileId: string): Promise<string> {
  const blob = await getFileBlobFromIdb(fileId);
  if (!blob) {
    throw new Error('Dosya yüklenemedi');
  }
  return URL.createObjectURL(blob);
}
