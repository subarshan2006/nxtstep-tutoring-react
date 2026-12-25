import React from "react";
import { createRoot } from "react-dom/client";
import Home from "./components/Home";
import Staff from "./components/Staff";
import "./styles.css";
import "./staff.css";

const base = import.meta.env.BASE_URL.replace(/\/$/, "");
const rawPath = base && location.pathname.startsWith(base) ? location.pathname.slice(base.length) : location.pathname;
const path = rawPath.replace(/\/$/, "") || "/";
createRoot(document.getElementById("root")).render(path === "/" ? <Home /> : <Staff path={path} />);
