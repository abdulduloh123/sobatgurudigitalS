import { useEffect, useState } from "react";
import { onAuthStateChanged, type Auth } from "firebase/auth";
import { adExpenseRows, AD_COST_START, type AdExpense } from "./adsReport";
import { localIsoDate } from "../../lib/financialReport";

/** Daily Meta spend from the cutover date on, shaped like expense records so the finance reports can count it. */
export function useAdExpenses(auth: Auth, enabled: boolean) {
  const [adExpenses, setAdExpenses] = useState<AdExpense[]>([]);
  const [adExpensesError, setAdExpensesError] = useState("");

  useEffect(() => {
    if (!enabled) {
      setAdExpenses([]);
      setAdExpensesError("");
      return;
    }
    let alive = true;
    let requestSeq = 0;

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      // Wait until the admin custom-token session is active; skip null or anonymous visitor sessions.
      if (!firebaseUser || firebaseUser.isAnonymous) return;
      const currentSeq = ++requestSeq;

      void (async () => {
        try {
          const token = await firebaseUser.getIdToken();
          const headers = { Authorization: `Bearer ${token}` };
          // A failed refresh still leaves the stored days usable, and the reason shows in Performa Iklan.
          await fetch("/api/meta/sync", { method: "POST", headers }).catch(() => undefined);
          const today = localIsoDate();
          const to = today > AD_COST_START ? today : AD_COST_START;
          const response = await fetch(`/api/meta/report?from=${AD_COST_START}&to=${to}`, { headers });
          const json = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`);
          if (alive && currentSeq === requestSeq) {
            setAdExpenses(adExpenseRows(Array.isArray(json.days) ? json.days : []));
            setAdExpensesError("");
          }
        } catch (cause) {
          if (alive && currentSeq === requestSeq) {
            setAdExpensesError(cause instanceof Error ? cause.message : "Gagal memuat biaya Meta.");
          }
        }
      })();
    });

    return () => {
      alive = false;
      unsubscribe();
    };
  }, [auth, enabled]);

  return { adExpenses, adExpensesError };
}

