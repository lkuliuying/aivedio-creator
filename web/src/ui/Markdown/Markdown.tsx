import { Check, Copy } from '@phosphor-icons/react';
import type { Token, Tokens } from 'marked';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import styles from './Markdown.module.css';
import { parseMarkdownTokens, safeLinkHref } from './safeMarkdown.ts';

function CodeBlock({ lang, text }: { lang?: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };
  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHead}>
        <span>{lang || 'text'}</span>
        <button type="button" className={styles.copyBtn} onClick={copy}>
          {copied ? <Check size={12} weight="bold" /> : <Copy size={12} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className={styles.pre}><code>{text}</code></pre>
    </div>
  );
}

function renderInline(tokens: readonly Token[] | undefined, keyPrefix: string): ReactNode[] {
  if (!tokens?.length) return [];
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case 'strong':
        return <strong key={key}>{renderInline((token as Tokens.Strong).tokens, key)}</strong>;
      case 'em':
        return <em key={key}>{renderInline((token as Tokens.Em).tokens, key)}</em>;
      case 'del':
        return <del key={key}>{renderInline((token as Tokens.Del).tokens, key)}</del>;
      case 'codespan':
        return <code key={key} className={styles.inlineCode}>{(token as Tokens.Codespan).text}</code>;
      case 'br':
        return <br key={key} />;
      case 'link': {
        const link = token as Tokens.Link;
        const href = safeLinkHref(link.href);
        if (!href) return <Fragment key={key}>{renderInline(link.tokens, key)}</Fragment>;
        return (
          <a key={key} className={styles.link} href={href} target="_blank" rel="noreferrer noopener">
            {renderInline(link.tokens, key)}
          </a>
        );
      }
      case 'text': {
        const txt = token as Tokens.Text;
        if (txt.tokens?.length) return <Fragment key={key}>{renderInline(txt.tokens, key)}</Fragment>;
        return <Fragment key={key}>{txt.text}</Fragment>;
      }
      default:
        // Treat raw HTML and unknown tokens strictly as inert text.
        return <Fragment key={key}>{'raw' in token ? String(token.raw) : ''}</Fragment>;
    }
  });
}

function renderBlock(token: Token, idx: number): ReactNode {
  const key = `b-${idx}`;
  switch (token.type) {
    case 'space':
      return null;
    case 'heading': {
      const h = token as Tokens.Heading;
      const cls = h.depth <= 1 ? styles.h1 : h.depth === 2 ? styles.h2 : styles.h3;
      const Tag = h.depth <= 1 ? 'h3' : 'h4';
      return <Tag key={key} className={cls}>{renderInline(h.tokens, key)}</Tag>;
    }
    case 'paragraph':
      return <p key={key}>{renderInline((token as Tokens.Paragraph).tokens, key)}</p>;
    case 'code': {
      const c = token as Tokens.Code;
      return <CodeBlock key={key} lang={c.lang} text={c.text} />;
    }
    case 'blockquote': {
      const q = token as Tokens.Blockquote;
      return (
        <blockquote key={key} className={styles.blockquote}>
          {q.tokens.map((child, i) => renderBlock(child, idx * 100 + i))}
        </blockquote>
      );
    }
    case 'list': {
      const list = token as Tokens.List;
      const Tag = list.ordered ? 'ol' : 'ul';
      return (
        <Tag key={key} className={styles.list}>
          {list.items.map((item, i) => (
            <li key={`${key}-i-${i}`}>
              {item.tokens.map((sub, j) =>
                sub.type === 'text'
                  ? <Fragment key={`${key}-t-${j}`}>{renderInline((sub as Tokens.Text).tokens, `${key}-${i}-${j}`) .length ? renderInline((sub as Tokens.Text).tokens, `${key}-${i}-${j}`) : (sub as Tokens.Text).text}</Fragment>
                  : renderBlock(sub, idx * 1000 + i * 20 + j),
              )}
            </li>
          ))}
        </Tag>
      );
    }
    case 'table': {
      const table = token as Tokens.Table;
      return (
        <div key={key} className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {table.header.map((cell, ci) => (
                  <th key={`${key}-h-${ci}`}>{renderInline(cell.tokens, `${key}-h-${ci}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, ri) => (
                <tr key={`${key}-r-${ri}`}>
                  {row.map((cell, ci) => (
                    <td key={`${key}-c-${ri}-${ci}`}>{renderInline(cell.tokens, `${key}-c-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'hr':
      return <hr key={key} className={styles.hr} />;
    default:
      return <p key={key}>{'raw' in token ? String(token.raw) : ''}</p>;
  }
}

/** Safe Markdown renderer producing pure React elements with zero dangerouslySetInnerHTML. */
export function Markdown({ content, className = '' }: { content: string; className?: string }) {
  const tokens = useMemo(() => parseMarkdownTokens(content), [content]);
  return (
    <div className={className ? `${styles.root} ${className}` : styles.root}>
      {tokens.map((token, idx) => renderBlock(token, idx))}
    </div>
  );
}
