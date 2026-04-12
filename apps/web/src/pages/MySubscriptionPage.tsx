import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8787";

interface Subscription {
  id: string;
  status: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEnd: string | null;
  cancelAtPeriodEnd: boolean;
  renewsAt: string | null;
  metadata: { payment_url?: string | null } | null;
}

interface Plan {
  name: string;
  price: string;
  currency: string;
  billingCycle: string;
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "long" }).format(new Date(iso));
}

function formatPrice(price: string, currency: string) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
  }).format(Number(price));
}

function formatCycle(cycle: string) {
  if (cycle === "monthly") return "/ bulan";
  if (cycle === "biweekly") return "/ 14 hari";
  if (cycle === "yearly") return "/ tahun";
  return `/ ${cycle}`;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: string }> = {
  active:   { label: "Aktif",       color: "bg-green-100 text-green-700 border-green-200",   icon: "check_circle" },
  trialing: { label: "Trial",       color: "bg-blue-100 text-blue-700 border-blue-200",       icon: "schedule" },
  past_due: { label: "Menunggak",   color: "bg-amber-100 text-amber-700 border-amber-200",    icon: "warning" },
  cancelled:{ label: "Dibatalkan",  color: "bg-red-100 text-red-600 border-red-200",           icon: "cancel" },
  expired:  { label: "Kadaluarsa",  color: "bg-gray-100 text-gray-500 border-gray-200",        icon: "event_busy" },
};

export function MySubscriptionPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [inputEmail, setInputEmail] = useState(searchParams.get("email") ?? "");
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const justSubscribed = searchParams.get("subscribed");

  async function fetchSubscription(e: string) {
    if (!e.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/subscriptions/by-email?email=${encodeURIComponent(e.trim())}`);
      const data = await res.json() as {
        data: { subscription: Subscription; plan: Plan } | null;
        error?: { message: string };
      };
      if (!res.ok) throw new Error(data.error?.message ?? "Gagal memuat data");
      setSubscription(data.data?.subscription ?? null);
      setPlan(data.data?.plan ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (email) fetchSubscription(email);
  }, [email]);

  function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    setEmail(inputEmail.trim());
  }

  const statusCfg = subscription ? (STATUS_CONFIG[subscription.status] ?? STATUS_CONFIG["expired"]) : null;

  return (
    <div className="min-h-dvh bg-[#F6F8FA]">
      {/* Header */}
      <header className="bg-white border-b border-gray-100 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-[#16A34A] rounded-lg flex items-center justify-center">
              <span className="material-symbols-outlined text-white text-base">payments</span>
            </div>
            <span className="font-bold text-base tracking-tight">PayFlow</span>
          </div>
          <button
            onClick={() => navigate("/plans")}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold text-[#16A34A] border border-[#16A34A]/30 hover:bg-[#16A34A]/5 transition"
          >
            <span className="material-symbols-outlined text-base">sell</span>
            Lihat Plans
          </button>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">

        {/* Banner sukses setelah subscribe */}
        {justSubscribed && (
          <div className="flex items-start gap-3 bg-green-50 border border-green-200 rounded-2xl px-5 py-4">
            <span className="material-symbols-outlined text-[#16A34A] text-xl mt-0.5" style={{ fontVariationSettings: "'FILL' 1" }}>
              check_circle
            </span>
            <div>
              <p className="font-bold text-green-800 text-sm">Subscription berhasil!</p>
              <p className="text-green-700 text-sm mt-0.5">
                Kamu telah subscribe ke <strong>{justSubscribed}</strong>. Masukkan email untuk melihat detailnya.
              </p>
            </div>
          </div>
        )}

        {/* Form cari email */}
        <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
          <p className="text-sm font-semibold text-gray-700 mb-3">Cek Status Subscription</p>
          <form onSubmit={handleLookup} className="flex gap-2">
            <input
              type="email"
              value={inputEmail}
              onChange={(e) => setInputEmail(e.target.value)}
              placeholder="Masukkan email kamu"
              className="flex-1 border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]/40 focus:border-[#16A34A] bg-white transition"
            />
            <button
              type="submit"
              disabled={loading}
              className="bg-[#16A34A] hover:bg-[#15803d] text-white font-semibold px-5 py-2.5 rounded-xl text-sm transition-all active:scale-95 disabled:opacity-50 whitespace-nowrap"
            >
              {loading ? "…" : "Cek"}
            </button>
          </form>
        </div>

        {/* Error */}
        {error && (
          <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl px-4 py-3">
            <span className="material-symbols-outlined text-base mt-0.5">error</span>
            {error}
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="flex justify-center py-12">
            <svg className="animate-spin h-6 w-6 text-[#16A34A]" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
          </div>
        )}

        {/* Tidak ada subscription */}
        {!loading && email && !error && !subscription && (
          <div className="bg-white rounded-2xl border border-gray-100 p-10 shadow-sm text-center space-y-4">
            <span className="material-symbols-outlined text-5xl text-gray-300 block">subscriptions</span>
            <p className="font-semibold text-gray-700">Belum ada subscription aktif</p>
            <p className="text-sm text-gray-400">Email ini belum terdaftar atau tidak punya subscription aktif.</p>
            <button
              onClick={() => navigate("/plans")}
              className="inline-flex items-center gap-2 bg-[#16A34A] hover:bg-[#15803d] text-white font-bold px-6 py-3 rounded-xl text-sm transition-all active:scale-95"
            >
              <span className="material-symbols-outlined text-base">sell</span>
              Pilih Plan
            </button>
          </div>
        )}

        {/* Kartu subscription */}
        {!loading && subscription && plan && statusCfg && (
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            {/* Header kartu */}
            <div className="bg-gradient-to-br from-[#16A34A] to-[#15803d] px-6 py-5 text-white">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-semibold opacity-75 uppercase tracking-widest mb-1">Subscription Aktif</p>
                  <h2 className="text-2xl font-bold">{plan.name}</h2>
                  <p className="text-sm opacity-80 mt-1">
                    {formatPrice(plan.price, plan.currency)} {formatCycle(plan.billingCycle)}
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full border ${statusCfg.color} bg-white`}>
                  <span className="material-symbols-outlined text-sm">{statusCfg.icon}</span>
                  {statusCfg.label}
                </span>
              </div>
            </div>

            {/* Detail info */}
            <div className="px-6 py-5 space-y-4">
              {/* Cancel notice */}
              {subscription.cancelAtPeriodEnd && (
                <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-700 text-sm rounded-xl px-4 py-3">
                  <span className="material-symbols-outlined text-base mt-0.5">info</span>
                  <span>Subscription akan berakhir pada <strong>{formatDate(subscription.currentPeriodEnd)}</strong>. Akses tetap aktif hingga saat itu.</span>
                </div>
              )}

              {/* Trial notice */}
              {subscription.status === "trialing" && subscription.trialEnd && (
                <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 text-blue-700 text-sm rounded-xl px-4 py-3">
                  <span className="material-symbols-outlined text-base mt-0.5">schedule</span>
                  <span>Trial berakhir pada <strong>{formatDate(subscription.trialEnd)}</strong>.</span>
                </div>
              )}

              {/* Past due notice + payment link */}
              {subscription.status === "past_due" && (
                <div className="flex flex-col gap-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl px-4 py-3">
                  <div className="flex items-start gap-2">
                    <span className="material-symbols-outlined text-base mt-0.5">warning</span>
                    <span>Pembayaran subscription kamu belum selesai. Segera lakukan pembayaran agar akses tidak terputus.</span>
                  </div>
                  {subscription.metadata?.payment_url && (
                    <a
                      href={subscription.metadata.payment_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 bg-red-600 hover:bg-red-700 text-white font-bold px-4 py-2.5 rounded-xl transition active:scale-95 text-sm"
                    >
                      <span className="material-symbols-outlined text-base">payment</span>
                      Bayar Sekarang
                    </a>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-400 mb-1">Mulai Periode</p>
                  <p className="font-semibold text-sm text-gray-800">{formatDate(subscription.currentPeriodStart)}</p>
                </div>
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-400 mb-1">{subscription.cancelAtPeriodEnd ? "Akses Hingga" : "Perpanjang"}</p>
                  <p className="font-semibold text-sm text-gray-800">{formatDate(subscription.currentPeriodEnd)}</p>
                </div>
              </div>

              <div className="bg-gray-50 rounded-xl p-4">
                <p className="text-xs text-gray-400 mb-1">Referensi ID</p>
                <p className="font-mono text-xs text-gray-600 break-all">{subscription.id}</p>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 pb-5">
              <button
                onClick={() => navigate("/plans")}
                className="w-full flex items-center justify-center gap-2 border border-gray-200 hover:border-[#16A34A] hover:text-[#16A34A] text-gray-600 font-semibold py-3 rounded-xl text-sm transition"
              >
                <span className="material-symbols-outlined text-base">sell</span>
                Lihat Semua Plans
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
