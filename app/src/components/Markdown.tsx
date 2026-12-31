import type { ReactNode } from 'react';
import { useI18n } from '../lib/i18n';

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((part) => part.length > 0);
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="md-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function renderLines(lines: string[], keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    nodes.push(...renderInline(line, `${keyPrefix}-${index}`));
  });
  return nodes;
}

const BLOCK_START = /^(```|#{1,4}\s|\s*[-*]\s+|\s*\d+\.\s+|\s*\|)/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  if (!line.includes('-')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseAlignments(line: string): Array<'left' | 'center' | 'right' | undefined> {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return undefined;
  });
}

export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  const { t } = useI18n();
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    if (line.trimStart().startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        code.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre className="md-code" key={`code-${key++}`}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = splitTableRow(line);
      const separatorCells = splitTableRow(lines[i + 1]);
      if (headerCells.length === separatorCells.length) {
        const tableKey = key++;
        const alignments = parseAlignments(lines[i + 1]);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push(
          <div className="md-table-wrap" key={`table-${tableKey}`}>
            <table className="md-table">
              <thead>
                <tr>
                  {headerCells.map((cell, column) => (
                    <th
                      key={column}
                      style={alignments[column] ? { textAlign: alignments[column] } : undefined}
                    >
                      {renderInline(cell, `table-${tableKey}-h-${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              {rows.length > 0 && (
                <tbody>
                  {rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {headerCells.map((_, column) => (
                        <td
                          key={column}
                          style={alignments[column] ? { textAlign: alignments[column] } : undefined}
                        >
                          {renderInline(row[column] ?? '', `table-${tableKey}-r-${rowIndex}-${column}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>,
        );
        continue;
      }
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = Math.min(4, heading[1].length + 1);
      const Tag = (`h${level}` as unknown) as 'h2';
      blocks.push(
        <Tag className={`md-heading md-h${level}`} key={`h-${key++}`}>
          {renderInline(heading[2], `h-${key}`)}
        </Tag>,
      );
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul className="md-list" key={`ul-${key++}`}>
          {items.map((item, index) => (
            <li key={index}>{renderInline(item, `li-${key}-${index}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol className="md-list md-ordered" key={`ol-${key++}`}>
          {items.map((item, index) => (
            <li key={index}>{renderInline(item, `oli-${key}-${index}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraph: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i])) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push(
      <p className="md-p" key={`p-${key++}`}>
        {renderLines(paragraph, `p-${key}`)}
      </p>,
    );
  }

  return <div className={`md ${className}`}>{blocks.length ? blocks : <p className="md-p md-empty">{t('(empty)')}</p>}</div>;
}
