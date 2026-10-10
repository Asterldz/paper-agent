'use client';

import type { EvidenceSource } from '@/types/agentRuntime';

export function PaperMessage({ content, sources, onSource }: { content: string; sources?: EvidenceSource[]; onSource: (source: EvidenceSource) => void }) {
  const inline = (text: string) => text.split(/(\[E\d+\]|\*\*[^*\n]+\*\*)/g).map((part, index) => {
    const source = sources?.find((item) => `[${item.id}]` === part);
    if (source) return <button className="paper-page-citation" key={index} onClick={() => onSource(source)} title={source.title} type="button">[{source.referenceNumber ? `参考 ${source.referenceNumber} · ` : ''}{source.url ? source.locator ?? '外部来源' : `P${source.pageNumber}`}]</button>;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
    return <span key={index}>{part}</span>;
  });
  const lines = content.replace(/\r/g, '').split('\n');
  const blocks = [];
  const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    const separator = lines[index + 1];
    if (line.includes('|') && separator?.includes('|') && cells(separator).every((cell) => /^:?-{3,}:?$/.test(cell))) {
      const headers = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) rows.push(cells(lines[index++]));
      blocks.push(<div className="paper-comparison-scroll" key={`table-${index}`}><table className="paper-comparison-table"><thead><tr>{headers.map((cell, column) => <th key={column} scope="col">{inline(cell)}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_cell, column) => <td key={column}>{inline(row[column] ?? '')}</td>)}</tr>)}</tbody></table></div>);
    } else if (/^#{1,4}\s/.test(line)) {
      blocks.push(<p className="mb-2 mt-3 font-semibold" key={index}>{inline(line.replace(/^#{1,4}\s+/, ''))}</p>); index++;
    } else {
      const text = [line]; index++;
      while (index < lines.length && lines[index].trim() && !/^#{1,4}\s/.test(lines[index]) && !(lines[index].includes('|') && lines[index + 1]?.includes('|') && cells(lines[index + 1]).every((cell) => /^:?-{3,}:?$/.test(cell)))) text.push(lines[index++]);
      blocks.push(<p className="mb-2 whitespace-pre-wrap last:mb-0" key={index}>{inline(text.join('\n'))}</p>);
    }
  }
  return <div className="paper-message-content">{blocks}</div>;
}
