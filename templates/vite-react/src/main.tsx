import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";
import "./index.css";

// `basename` mirrors `vite.config.ts`'s `base` so client-side routing stays
// consistent with the `/apps/{slug}/` sub-path the app is published under.
// Stripped of its trailing slash: Next.js's default `trailingSlash: false`
// 308-redirects `/apps/{slug}/` to `/apps/{slug}` (no trailing slash), so
// that's the only pathname a browser ever actually lands on. React Router
// requires the pathname to start with `basename` exactly -- a basename with
// a trailing slash (e.g. "/apps/todo/") never matches that pathname
// ("/apps/todo"), so the router renders nothing (confirmed via the "is not
// able to match the URL" console warning + blank page on every published app).
const basename = import.meta.env.BASE_URL.replace(/\/$/, "");

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
