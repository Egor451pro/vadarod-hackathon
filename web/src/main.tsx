import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { OperatorPanel } from "./OperatorPanel";
import "./styles.css";

const isOperator = typeof window !== "undefined" && /#\/?operator\b/i.test(window.location.hash);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isOperator ? <OperatorPanel /> : <App />}
  </StrictMode>,
);
