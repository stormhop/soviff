import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

export function Disclosure({label, open, children}: {label:ReactNode; open?:boolean; children:ReactNode}) {
  return <details className="disclosure" open={open}><summary><ChevronRight size={14} aria-hidden />{label}</summary>{children}</details>;
}
