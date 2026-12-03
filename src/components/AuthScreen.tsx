import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BarChart3,
  Download,
  FolderArchive,
  HardDrive,
  Lock,
  LogIn,
  Moon,
  ShieldCheck,
  Sun,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import {
  type AppCryptoKey,
  generateIdentityKeyPair,
  unwrapPrivateKeyWithPassword,
  wrapPrivateKeyWithPassword,
} from '../lib/crypto';
import { downloadProjectZip } from '../lib/downloadZip';
import type { UserProfile } from '../types';

interface AuthScreenProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAuthenticated: (user: UserProfile, privateKey: AppCryptoKey | null) => void;
}

export function AuthScreen({ theme, onToggleTheme, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [zipLoading, setZipLoading] = useState(false);

  async function handleDownloadZip() {
    if (zipLoading) return;
    setZipLoading(true);
    setError(null);
    try {
      await downloadProjectZip();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP arşivi indirilemedi.');
    } finally {
      setZipLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const kp = await generateIdentityKeyPair();
      const encryptedPrivateKey = await wrapPrivateKeyWithPassword(kp.privateKeyJwk, password);
      const data = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          username,
          displayName,
          email,
          password,
          publicKeyJwk: kp.publicKeyJwk,
          encryptedPrivateKey,
        }),
      });
      setAuthToken(data.token);
      onAuthenticated(data.user, kp.privateKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt başarısız.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setAuthToken(data.token);
      let privKey = await unwrapPrivateKeyWithPassword(data.user.encryptedPrivateKey, password);
      if (!privKey) {
        const kp = await generateIdentityKeyPair();
        privKey = kp.privateKey;
      }
      onAuthenticated(data.user, privKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Giriş başarısız.');
    } finally {
      setLoading(false);
    }
  }

  async function handleQuickStart() {
    setError(null);
    setLoading(true);
    try {
      const suffix = Math.floor(1000 + Math.random() * 9000);
      const quickUser = `uye_${suffix}`;
      const quickPass = `TR_${suffix}_Key!`;
      const kp = await generateIdentityKeyPair();
      const encryptedPrivateKey = await wrapPrivateKeyWithPassword(kp.privateKeyJwk, quickPass);
      const data = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          username: quickUser,
          displayName: `Misafir Üye ${suffix}`,
          email: `${quickUser}@trdiscord.local`,
          password: quickPass,
          publicKeyJwk: kp.publicKeyJwk,
          encryptedPrivateKey,
        }),
      });
      setAuthToken(data.token);
      onAuthenticated(data.user, kp.privateKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hızlı giriş oluşturulamadı.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100 transition-colors">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-slate-50/90 dark:bg-[#0B0D12]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            className="font-display font-bold text-lg tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            TRDiscord
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a
              href="#ozellikler"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Özellikler
            </a>
            <a
              href="#guvenlik"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Güvenlik
            </a>
            <a
              href="#analiz"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Analiz
            </a>
            <a
              href="#kaynak-kod"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Siteyi İndir
            </a>
          </nav>

          <button
            type="button"
            disabled={zipLoading}
            onClick={handleDownloadZip}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{zipLoading ? 'Hazırlanıyor...' : 'Siteyi İndir (.zip)'}</span>
          </button>
        </div>
      </header>

      {/* Hero Split + Live Auth Portal */}
      <section id="top" className="max-w-7xl mx-auto w-full px-6 py-12 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          <div className="lg:col-span-6 space-y-6 pt-2">
            <div className="flex items-center justify-between gap-4">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                Uçtan Uca Şifreli İletişim · Gerçek Zamanlı Ses ve Veri Altyapısı
              </p>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors shrink-0"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{theme === 'dark' ? 'Aydınlık' : 'Karanlık'}</span>
              </button>
            </div>

            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]">
              Topluluklarınız için güvenli, hızlı ve kesintisiz web iletişim platformu.
            </h1>

            <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Sesli ve yazılı kanallar kurun, rol tabanlı yetkilendirme ve moderasyon araçlarıyla sunucunuzu yönetin, sınırsız kapasiteyle dosya paylaşın ve tüm etkileşimi CSV/PDF raporlarıyla analiz edin.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={loading}
                onClick={handleQuickStart}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <span>Uygulamaya Anında Gir</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={zipLoading}
                onClick={handleDownloadZip}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-900 dark:text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <FolderArchive className="w-4 h-4 text-indigo-500" />
                <span>{zipLoading ? 'ZIP Hazırlanıyor...' : 'Siteyi ZIP İndir'}</span>
              </button>
            </div>

            <div className="pt-4 grid grid-cols-3 gap-6 border-t border-slate-200 dark:border-slate-800/80">
              <div>
                <p className="font-display text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  AES-256
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Tarayıcı içi şifreleme
                </p>
              </div>
              <div>
                <p className="font-display text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  WebRTC
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Sesli oda ve arama
                </p>
              </div>
              <div>
                <p className="font-display text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  Sınırsız
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Akış dosya paylaşımı
                </p>
              </div>
            </div>
          </div>

          {/* Auth Card */}
          <div className="lg:col-span-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] p-6 sm:p-8 shadow-sm">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0D12] mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`flex-1 py-2 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Kayıt Ol
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 py-2 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Giriş Yap
                </button>
              </div>

              {error && (
                <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-medium">
                  {error}
                </div>
              )}

              {mode === 'register' ? (
                <form onSubmit={handleRegister} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Kullanıcı Adı
                      </label>
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="ornek_kullanici"
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Görünen Ad
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Adınız Soyadınız"
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      E-posta Adresi
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="adiniz@alanadi.com"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Şifre (en az 6 karakter)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{loading ? 'Şifreleme Anahtarları Üretiliyor...' : 'Hesap Oluştur ve Katıl'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Kullanıcı Adı veya E-posta
                    </label>
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="kullanici_adi veya e-posta"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Şifre
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{loading ? 'Doğrulanıyor...' : 'Giriş Yap'}</span>
                  </button>
                </form>
              )}

              <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Kayıt formu doldurmadan test etmek için:
                </span>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleQuickStart}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <span>Hızlı Hesap Aç</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Bento Grid */}
      <section id="ozellikler" className="max-w-7xl mx-auto w-full px-6 py-12 border-t border-slate-200 dark:border-slate-800/80">
        <div className="max-w-2xl mb-8">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Tam Kapsamlı Topluluk Altyapısı
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
            Gerçek zamanlı sekme senkronizasyonu ve tarayıcı içi kalıcı depolama üzerinde çalışan dört temel modül.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-7 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
            <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400 mb-2">
              <Volume2 className="w-4 h-4" />
              <span>01. Sunucular, Sesli Odalar ve Direkt Arama</span>
            </div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Yazılı ve Sesli Kanallar Arasında Kesintisiz Geçiş
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Kendi sunucunuzu oluşturun, metin ve ses kanalları açın, arkadaşlık isteklerini yönetin ve doğrudan WebRTC altyapısıyla birebir sesli aramalar başlatın. Profil yanındaki mikrofon, sağırlaştırma ve ayar kontrollerine her ekrandan anında erişin.
            </p>
          </div>

          <div id="guvenlik" className="md:col-span-5 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400 mb-2">
              <Lock className="w-4 h-4" />
              <span>02. Uçtan Uca Şifreleme</span>
            </div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              ECDH P-256 ve AES-256-GCM
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Tüm mesajlar gönderilmeden önce tarayıcıda Web Crypto API ile şifrelenir; her kanal ve direkt sohbet için anahtar parmak izi doğrulanabilir.
            </p>
          </div>

          <div className="md:col-span-5 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-400 mb-2">
              <ShieldCheck className="w-4 h-4" />
              <span>03. Rol Yönetimi ve Moderasyon</span>
            </div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Yetki Matrisi ve Denetim Kaydı
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Özel roller tanımlayın, üyelere atayın; susturma, atma, yasaklama ve mesaj silme işlemlerini sunucu denetim kaydıyla izleyin.
            </p>
          </div>

          <div id="analiz" className="md:col-span-7 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
            <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400 mb-2">
              <BarChart3 className="w-4 h-4" />
              <span>04. Sınırsız Dosya Paylaşımı ve Analiz Paneli</span>
            </div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Canlı Etkileşim Grafikleri, CSV ve PDF Dışa Aktarım
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Boyut sınırı olmadan dosya yükleyin ve indirin. Günlük mesaj trendlerini, 24 saatlik yoğunluk profilini, kanal dağılımını ve en aktif üyeleri tek tıkla CSV veya Türkçe PDF raporu olarak indirin.
            </p>
          </div>
        </div>
      </section>

      {/* Download Static Website ZIP Section */}
      <section id="kaynak-kod" className="max-w-7xl mx-auto w-full px-6 py-12 border-t border-slate-200 dark:border-slate-800/80">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
              <HardDrive className="w-4 h-4" />
              <span>Tek Tıkla Açılan Statik Web Sitesi Paketi</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              TRDiscord Web Sitesini ZIP Olarak İndirin
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Kurulum, Node.js veya terminal komutu gerektirmez. İndirdiğiniz ZIP arşivini klasöre çıkartıp içindeki <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">index.html</code> dosyasına çift tıklamanız yeterlidir; site doğrudan tarayıcınızda çalışır veya herhangi bir web sunucusuna yüklenebilir.
            </p>
          </div>

          <button
            type="button"
            disabled={zipLoading}
            onClick={handleDownloadZip}
            className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>{zipLoading ? 'ZIP Oluşturuluyor...' : 'trdiscord-site.zip İndir'}</span>
          </button>
        </div>
      </section>

      <footer className="mt-auto px-6 py-5 border-t border-slate-200 dark:border-slate-800/80">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-500">
          <span>TRDiscord · Türkçe Topluluk İletişim Platformu</span>
          <span>WebRTC Ses · AES-256-GCM · Mobil Uyumlu Web Uygulaması</span>
        </div>
      </footer>
    </div>
  );
}
