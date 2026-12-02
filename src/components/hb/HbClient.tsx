"use client";

import dynamic from "next/dynamic";

// De geldmodule draait alleen in de browser (react-router, localStorage).
const HbRoot = dynamic(() => import("./HbRoot"), {
  ssr: false,
  loading: () => <p className="py-10 text-sm text-steen">Geld laden…</p>,
});

export function HbClient() {
  return <HbRoot />;
}
