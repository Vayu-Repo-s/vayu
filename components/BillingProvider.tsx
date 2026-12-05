"use client";

import { createContext, useContext, type ReactNode } from "react";

type BillingContextValue = {
  access: "free" | "trial" | "pro" | "unrestricted" | undefined;
  planOpen: boolean;
  showPlan: () => void;
};

const BillingContext = createContext<BillingContextValue | null>(null);
export function useBilling() {
  return useContext(BillingContext);
}


const unrestricted: BillingContextValue = { access: "unrestricted", planOpen: false, showPlan: () => {} };
export function BillingProvider({ children }: { children: ReactNode }) { return <BillingContext.Provider value={unrestricted}>{children}</BillingContext.Provider>; }
