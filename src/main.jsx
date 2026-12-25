import React from "react";
import { createRoot } from "react-dom/client";
import Home from "./components/Home";
import Staff from "./components/Staff";
import "./styles.css";
import "./staff.css";

const path = location.pathname.replace(/\/$/, "") || "/";
createRoot(document.getElementById("root")).render(path === "/" ? <Home /> : <Staff path={path} />);
