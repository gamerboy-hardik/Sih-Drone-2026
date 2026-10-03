'use client';

import { Check, Copy, Download, Printer } from 'lucide-react';
import { useState } from 'react';

export default function ReportActions({ report }: { report: Record<string, unknown> }) {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const serialized = JSON.stringify(report, null, 2);
  const copy = async () => {
    await navigator.clipboard.writeText(serialized);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([serialized], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'raksha-sitrep.json'; link.click();
    URL.revokeObjectURL(url);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 1500);
  };
  return (
    <div className="flex items-center gap-2">
      <button onClick={() => window.print()} className="flex items-center gap-1.5 px-3 py-1.5 bg-hover border border-line-strong text-secondary font-bold rounded"><Printer className="w-3.5 h-3.5" />Print / PDF</button>
      <button onClick={download} className="flex items-center gap-1.5 px-3 py-1.5 bg-hover border border-line-strong text-secondary font-bold rounded"><Download className="w-3.5 h-3.5" />{downloaded ? 'Downloaded!' : 'Export JSON'}</button>
      <button onClick={() => void copy()} className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded shadow-lg">{copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copied ? 'Copied!' : 'Copy SITREP'}</button>
    </div>
  );
}
