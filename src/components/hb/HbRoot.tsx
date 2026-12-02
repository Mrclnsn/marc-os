"use client";

import "./hb.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import { ApiError } from "./lib/api";

/** Geld privé als app binnen de app: eigen router onder /geld/prive en eigen querycache. */
export default function HbRoot() {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            // Geen herhaling bij invoer- of inlogfouten; wel bij een module die nog opstart.
            retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      <BrowserRouter basename="/geld/prive">
        <div className="hb">
          <App />
        </div>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
