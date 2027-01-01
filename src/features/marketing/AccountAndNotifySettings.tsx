import { useCallback, useEffect, useState } from "react";
import { signInWithCustomToken, type Auth } from "firebase/auth";
import { Bell, CheckCircle2, Mail, Send, Smartphone, Trash2, TriangleAlert, UserCog } from "lucide-react";

type UserSession = { id?: string; name: string; username: string; role: string };

type NotifyState = {
  settings: { emailEnabled: boolean; emailTo: string; emailFrom: string; pushEnabled: boolean };
  resendConfigured: boolean;
  pushConfigured: boolean;
  vapidPublicKey: string;
  devices: { id: string; label: string; updatedAt: string | null }[];
};

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

function detectDeviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/i.test(ua) ? "iOS" : /Android/i.test(ua) ? "Android" : /Mac/i.test(ua) ? "macOS" : /Win/i.test(ua) ? "Windows" : "Desktop";
  const browser = /Edg/i.test(ua) ? "Edge" : /Chrome/i.test(ua) ? "Chrome" : /Safari/i.test(ua) ? "Safari" : /Firefox/i.test(ua) ? "Firefox" : "Browser";
  return `${os} · ${browser}`;
}

export default function AccountAndNotifySettings({
  auth,
  user,
  onUserUpdated,
}: {
  auth: Auth;
  user: UserSession;
  onUserUpdated: (updated: UserSession) => void;
}) {
  const isAdmin = user.role === "admin";

  // Profile form state
  const [name, setName] = useState(user.name || "");
  const [username, setUsername] = useState(user.username || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Notification settings state (Admin only)
  const [notifyState, setNotifyState] = useState<NotifyState | null>(null);
  const [savingNotify, setSavingNotify] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);
  const [notifyMsg, setNotifyMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setName(user.name || "");
    setUsername(user.username || "");
  }, [user.name, user.username]);

  const authFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    const token = await auth.currentUser?.getIdToken();
    const res = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}`, ...(init.headers || {}) },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  }, [auth]);

  const loadNotifySettings = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const data = await authFetch("/api/meta/notify-settings");
      setNotifyState(data);
    } catch (err) {
      setNotifyMsg({ type: "err", text: err instanceof Error ? err.message : "Gagal memuat pengaturan notifikasi." });
    }
  }, [isAdmin, authFetch]);

  useEffect(() => {
    void loadNotifySettings();
  }, [loadNotifySettings]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const res = await authFetch("/api/auth/internal-session", {
        method: "PUT",
        body: JSON.stringify({
          name: name.trim(),
          username: username.trim(),
          currentPassword: currentPassword || undefined,
          newPassword: newPassword || undefined,
        }),
      });
      if (typeof res.token === "string") {
        await signInWithCustomToken(auth, res.token);
      }
      if (res.user) {
        onUserUpdated(res.user);
      }
      setCurrentPassword("");
      setNewPassword("");
      setProfileMsg({ type: "ok", text: "Profil berhasil diperbarui! Nama lengkap baru langsung berlaku di Kuitansi SPJ & histori penjualan." });
    } catch (err) {
      setProfileMsg({ type: "err", text: err instanceof Error ? err.message : "Gagal memperbarui profil." });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveNotify(e: React.FormEvent) {
    e.preventDefault();
    if (!notifyState) return;
    setSavingNotify(true);
    setNotifyMsg(null);
    try {
      await authFetch("/api/meta/notify-settings", {
        method: "POST",
        body: JSON.stringify(notifyState.settings),
      });
      setNotifyMsg({ type: "ok", text: "Pengaturan notifikasi Email (Resend) & Push berhasil disimpan!" });
      void loadNotifySettings();
    } catch (err) {
      setNotifyMsg({ type: "err", text: err instanceof Error ? err.message : "Gagal menyimpan pengaturan notifikasi." });
    } finally {
      setSavingNotify(false);
    }
  }

  async function handleEnableDevicePush() {
    if (!notifyState?.vapidPublicKey) {
      setNotifyMsg({ type: "err", text: "VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY belum diisi di Vercel Environment Variables." });
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setNotifyMsg({ type: "err", text: "Browser ini belum mendukung Web Push. Di iPhone/iPad (Safari), klik Share → Add to Home Screen dulu, lalu buka dari ikon layar utama." });
      return;
    }
    setPushBusy(true);
    setNotifyMsg(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Izin notifikasi ditolak di browser. Aktifkan izin notifikasi pada pengaturan situs browser Anda.");
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub = existing || (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(notifyState.vapidPublicKey),
      }));
      await authFetch("/api/meta/push-subscribe", {
        method: "POST",
        body: JSON.stringify({ subscription: sub.toJSON(), label: detectDeviceLabel() }),
      });
      setNotifyMsg({ type: "ok", text: `Notifikasi browser aktif di perangkat ini (${detectDeviceLabel()})!` });
      void loadNotifySettings();
    } catch (err) {
      setNotifyMsg({ type: "err", text: err instanceof Error ? err.message : "Gagal mengaktifkan push notification." });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleRemoveDevice(id: string) {
    try {
      await authFetch("/api/meta/push-unsubscribe", { method: "POST", body: JSON.stringify({ id }) });
      void loadNotifySettings();
    } catch (err) {
      setNotifyMsg({ type: "err", text: err instanceof Error ? err.message : "Gagal menghapus perangkat." });
    }
  }

  async function handleTestNotification() {
    setTestingNotify(true);
    setNotifyMsg(null);
    try {
      const res = await authFetch("/api/meta/push-test", { method: "POST" });
      const parts: string[] = [];
      if (res.email?.sent) parts.push("Email Resend terkirim ✓");
      else if (res.email?.reason) parts.push(`Email: ${res.email.reason}`);
      if (res.push?.sent > 0) parts.push(`Push terkirim ke ${res.push.sent} perangkat ✓`);
      else if (res.push?.reason) parts.push(`Push: ${res.push.reason}`);
      setNotifyMsg({ type: parts.some((p) => p.includes("✓")) ? "ok" : "err", text: parts.join(" · ") || "Tes selesai." });
    } catch (err) {
      setNotifyMsg({ type: "err", text: err instanceof Error ? err.message : "Gagal mengirim tes notifikasi." });
    } finally {
      setTestingNotify(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-black text-blue-950">{isAdmin ? "Profil Akun & Notifikasi Penjualan" : "Pengaturan Profil Saya"}</h1>
        <p className="text-sm text-gray-500 mt-1">
          {isAdmin
            ? "Kelola nama lengkap, akun login, serta notifikasi otomatis via Email (Resend) & Browser Push saat ada closing."
            : "Perbarui nama lengkap Anda (dipakai di Kuitansi SPJ & komisi), username, atau password login."}
        </p>
      </div>

      {/* SECTION 1: PROFILE & PASSWORD */}
      <form onSubmit={handleSaveProfile} className="rounded-2xl border bg-white p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-2 border-b pb-3">
          <UserCog size={20} className="text-blue-600" />
          <h2 className="font-extrabold text-gray-800">Profil &amp; Keamanan Akun</h2>
        </div>

        {profileMsg && (
          <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${profileMsg.type === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
            {profileMsg.type === "ok" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" /> : <TriangleAlert size={18} className="mt-0.5 shrink-0 text-rose-600" />}
            <span>{profileMsg.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="block text-xs font-bold text-gray-600 uppercase">Nama Lengkap (Tampil di Kuitansi SPJ)</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm font-semibold text-gray-800"
              placeholder="Contoh: Siti Rahmawati, S.Pd"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-bold text-gray-600 uppercase">Username Login</label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm font-semibold text-gray-800"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t">
          <div className="space-y-1">
            <label className="block text-xs font-bold text-gray-600 uppercase">Password Lama (isi jika ingin ganti password)</label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              className="w-full rounded-lg border px-3 py-2 text-sm"
              placeholder="Kosongkan jika tidak ganti password"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-bold text-gray-600 uppercase">Password Baru (min. 8 karakter)</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              className="w-full rounded-lg border px-3 py-2 text-sm"
              placeholder="Minimal 8 karakter"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
          >
            {savingProfile ? "Menyimpan…" : "Simpan Perubahan Profil"}
          </button>
        </div>
      </form>

      {/* SECTION 2: SALE NOTIFICATIONS (ADMIN ONLY) */}
      {isAdmin && notifyState && (
        <form onSubmit={handleSaveNotify} className="rounded-2xl border bg-white p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <div className="flex items-center gap-2">
              <Bell size={20} className="text-blue-600" />
              <div>
                <h2 className="font-extrabold text-gray-800">Notifikasi Penjualan Real-Time (Resend Email &amp; Browser Push)</h2>
                <p className="text-xs text-gray-500">Setiap kali ada input penjualan baru, kirim notifikasi ke Email dan HP/Laptop Anda.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleTestNotification()}
              disabled={testingNotify}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
            >
              <Send size={13} /> {testingNotify ? "Mengirim Tes…" : "Kirim Tes Notifikasi"}
            </button>
          </div>

          {notifyMsg && (
            <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${notifyMsg.type === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
              {notifyMsg.type === "ok" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" /> : <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber-600" />}
              <span>{notifyMsg.text}</span>
            </div>
          )}

          {/* Resend Email Box */}
          <div className="rounded-xl border p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail size={16} className="text-blue-600" />
                <span className="font-bold text-sm text-gray-800">Notifikasi Email via Resend</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${notifyState.resendConfigured ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                  {notifyState.resendConfigured ? "RESEND_API_KEY Aktif" : "RESEND_API_KEY Belum Diisi di Vercel"}
                </span>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyState.settings.emailEnabled}
                  onChange={(e) => setNotifyState({ ...notifyState, settings: { ...notifyState.settings, emailEnabled: e.target.checked } })}
                  className="h-4 w-4 rounded text-blue-600"
                />
                <span className="text-xs font-bold text-gray-700">Aktif</span>
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-gray-600">Email Penerima (pisahkan koma jika &gt; 1)</label>
                <input
                  type="text"
                  value={notifyState.settings.emailTo}
                  onChange={(e) => setNotifyState({ ...notifyState, settings: { ...notifyState.settings, emailTo: e.target.value } })}
                  placeholder="owner@gmail.com, finance@gmail.com"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-gray-600">Alamat Pengirim (Resend From)</label>
                <input
                  type="text"
                  value={notifyState.settings.emailFrom}
                  onChange={(e) => setNotifyState({ ...notifyState, settings: { ...notifyState.settings, emailFrom: e.target.value } })}
                  placeholder="Sobat Guru Digital <onboarding@resend.dev>"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Browser Push Notification Box */}
          <div className="rounded-xl border p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone size={16} className="text-blue-600" />
                <span className="font-bold text-sm text-gray-800">Push Notification Browser (Android, iOS PWA, Windows, Mac)</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${notifyState.pushConfigured ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                  {notifyState.pushConfigured ? "VAPID Aktif" : "VAPID Key Belum Diisi di Vercel"}
                </span>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyState.settings.pushEnabled}
                  onChange={(e) => setNotifyState({ ...notifyState, settings: { ...notifyState.settings, pushEnabled: e.target.checked } })}
                  className="h-4 w-4 rounded text-blue-600"
                />
                <span className="text-xs font-bold text-gray-700">Aktif</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-50 rounded-lg p-3">
              <p className="text-xs text-gray-600 max-w-xl">
                Klik tombol di samping di HP atau Laptop Anda untuk menerima popup notifikasi otomatis saat ada penjualan baru. <b>Khusus iPhone/iPad (Safari):</b> klik <i>Share → Add to Home Screen</i> dulu, lalu buka dari ikon layar utama.
              </p>
              <button
                type="button"
                onClick={() => void handleEnableDevicePush()}
                disabled={pushBusy}
                className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap"
              >
                {pushBusy ? "Mengaktifkan…" : "Aktifkan di Perangkat Ini"}
              </button>
            </div>

            {notifyState.devices.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-gray-500 uppercase">Perangkat Terdaftar ({notifyState.devices.length})</p>
                <ul className="divide-y rounded-lg border text-xs">
                  {notifyState.devices.map((dev) => (
                    <li key={dev.id} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <span className="font-bold text-gray-800">{dev.label}</span>
                        {dev.updatedAt && <span className="ml-2 text-gray-400">· {new Date(dev.updatedAt).toLocaleString("id-ID")}</span>}
                      </div>
                      <button type="button" onClick={() => void handleRemoveDevice(dev.id)} className="text-rose-500 hover:text-rose-700" title="Hapus perangkat">
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingNotify}
              className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
            >
              {savingNotify ? "Menyimpan…" : "Simpan Pengaturan Notifikasi"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
