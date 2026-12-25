import React from "react";
import { createRoot } from "react-dom/client";
import Home from "./components/Home";
import Staff from "./components/Staff";
import Legal from "./components/Legal";
import { LEGAL_ROUTE_MAP } from "./legalContent";
import "./styles.css";
import "./staff.css";

const base = import.meta.env.BASE_URL.replace(/\/$/, "");
const rawPath = base && location.pathname.startsWith(base) ? location.pathname.slice(base.length) : location.pathname;
const path = rawPath.replace(/\/$/, "").replace(/\.html$/, "") || "/";
const legalPage = LEGAL_ROUTE_MAP[path];

createRoot(document.getElementById("root")).render(
  path === "/" ? <Home /> : legalPage ? <Legal page={legalPage} /> : <Staff path={path} />
);
