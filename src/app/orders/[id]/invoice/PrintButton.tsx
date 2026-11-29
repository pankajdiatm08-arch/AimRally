"use client";
import { Download } from "lucide-react";

export default function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="btn-primary gap-1.5 text-sm"
    >
      <Download className="h-4 w-4" aria-hidden />
      Download as PDF
    </button>
  );
}
