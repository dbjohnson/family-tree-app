import React, { useRef, useState } from 'react';
import { Bold, Eye, Italic, Link2, List, Pencil, Quote, Save } from 'lucide-react';
import { NoteContent } from './NoteContent.tsx';

interface NoteEditorProps {
  title?: string;
  onTitleChange?: (next: string) => void;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
  onSubmit?: () => void;
  onCancel?: () => void;
  submitLabel?: string;
}

export const NoteEditor: React.FC<NoteEditorProps> = ({
  title = '',
  onTitleChange,
  value,
  onChange,
  placeholder = 'Write a note... Supports links ([Label](https://...) or pasted URLs), **bold**, *italic*, and - lists',
  rows = 4,
  autoFocus = false,
  onSubmit,
  onCancel,
  submitLabel = 'Save note',
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  const wrapSelection = (before: string, after: string, fallback: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${before}${fallback}${after}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || fallback;
    const next = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const prefixLines = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(value ? `${value}\n${prefix}` : prefix);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = value.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
    const slice = value.slice(lineStart, lineEnd);
    const updated = slice
      .split('\n')
      .map((line) => (line.startsWith(prefix) ? line : `${prefix}${line}`))
      .join('\n');
    onChange(`${value.slice(0, lineStart)}${updated}${value.slice(lineEnd)}`);
    requestAnimationFrame(() => {
      el.focus();
    });
  };

  const openLinkPopover = () => {
    const el = textareaRef.current;
    if (el && el.selectionEnd > el.selectionStart) {
      const selected = value.slice(el.selectionStart, el.selectionEnd).trim();
      if (/^https?:\/\//i.test(selected)) {
        setLinkUrl(selected);
        setLinkLabel('');
      } else {
        setLinkLabel(selected);
        setLinkUrl('');
      }
    } else {
      setLinkLabel('');
      setLinkUrl('');
    }
    setPreview(false);
    setLinkOpen((v) => !v);
  };

  const insertLink = () => {
    const rawUrl = linkUrl.trim();
    if (!rawUrl) return;
    const normalizedUrl = /^https?:\/\/|^mailto:/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const label = linkLabel.trim() || rawUrl.replace(/^https?:\/\//i, '');
    const md = `[${label}](${normalizedUrl})`;

    const el = textareaRef.current;
    if (!el) {
      onChange(value ? `${value} ${md}` : md);
    } else {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${value.slice(0, start)}${md}${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + md.length;
        el.setSelectionRange(pos, pos);
      });
    }
    setLinkOpen(false);
    setLinkLabel('');
    setLinkUrl('');
  };

  return (
    <div className="overflow-hidden rounded-lg border border-[#D8D0C2] bg-white focus-within:border-[#2C5B46]">
      {/* Formatting Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[#E7E0D3] bg-[#FAF6EE] px-2 py-1">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={preview}
            onClick={() => wrapSelection('**', '**', 'bold text')}
            title="Bold"
            className="flex h-6 w-6 items-center justify-center rounded text-[#4E5751] hover:bg-[#EFE9DC] disabled:opacity-40"
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={preview}
            onClick={() => wrapSelection('*', '*', 'italic text')}
            title="Italic"
            className="flex h-6 w-6 items-center justify-center rounded text-[#4E5751] hover:bg-[#EFE9DC] disabled:opacity-40"
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={openLinkPopover}
            title="Insert link"
            className={`flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium transition ${
              linkOpen
                ? 'bg-[#2C5B46] text-white'
                : 'text-[#4E5751] hover:bg-[#EFE9DC]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Link</span>
          </button>
          <button
            type="button"
            disabled={preview}
            onClick={() => prefixLines('- ')}
            title="Bullet list"
            className="flex h-6 w-6 items-center justify-center rounded text-[#4E5751] hover:bg-[#EFE9DC] disabled:opacity-40"
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={preview}
            onClick={() => prefixLines('> ')}
            title="Quote"
            className="flex h-6 w-6 items-center justify-center rounded text-[#4E5751] hover:bg-[#EFE9DC] disabled:opacity-40"
          >
            <Quote className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setLinkOpen(false);
            setPreview((v) => !v);
          }}
          className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#4E5751] hover:bg-[#EFE9DC]"
        >
          {preview ? (
            <>
              <Pencil className="h-3 w-3" /> Edit
            </>
          ) : (
            <>
              <Eye className="h-3 w-3" /> Preview
            </>
          )}
        </button>
      </div>

      {/* Inline Link Inserter */}
      {linkOpen && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E7E0D3] bg-[#FCF9F3] px-2 py-1.5">
          <input
            type="text"
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
            placeholder="Link label (optional)"
            className="min-w-[100px] flex-1 rounded border border-[#D8D0C2] bg-white px-2 py-1 text-[11px] outline-none focus:border-[#2C5B46]"
          />
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                insertLink();
              } else if (e.key === 'Escape') {
                setLinkOpen(false);
              }
            }}
            placeholder="https://example.com"
            autoFocus
            className="min-w-[140px] flex-[1.5] rounded border border-[#D8D0C2] bg-white px-2 py-1 text-[11px] outline-none focus:border-[#2C5B46]"
          />
          <button
            type="button"
            onClick={insertLink}
            disabled={!linkUrl.trim()}
            className="rounded bg-[#2C5B46] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#224837] disabled:opacity-40"
          >
            Insert
          </button>
        </div>
      )}

      {/* Optional Note Title */}
      {onTitleChange && !preview && (
        <input
          type="text"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          onKeyDown={(e) => {
            if (onSubmit && (e.metaKey || e.ctrlKey) && e.key === 'Enter' && value.trim()) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder="Title (optional)"
          className="block w-full border-b border-[#E7E0D3] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-semibold text-[#1E2420] placeholder:font-normal placeholder:text-[#969D98] outline-none"
        />
      )}

      {/* Body: Editor or Live Preview */}
      {preview ? (
        <div className="min-h-[82px] p-2.5">
          {title.trim() && (
            <div className="mb-1 text-xs font-semibold text-[#5C4426]">{title.trim()}</div>
          )}
          {value.trim() ? (
            <NoteContent text={value} />
          ) : (
            <div className="text-xs italic text-[#8A918B]">Nothing to preview yet.</div>
          )}
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          rows={rows}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (onSubmit && (e.metaKey || e.ctrlKey) && e.key === 'Enter' && value.trim()) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder={placeholder}
          className="block w-full resize-y bg-white p-2.5 text-xs leading-relaxed text-[#1E2420] outline-none"
        />
      )}

      {/* Optional Save / Cancel Footer for Inline Mode */}
      {(onSubmit || onCancel) && (
        <div className="flex items-center justify-between gap-2 border-t border-[#E7E0D3] bg-[#FAF6EE] px-2.5 py-1.5">
          <span className="text-[10px] text-[#7D847E]">
            Paste URLs or use [label](url), **bold**, *italic*, - lists
          </span>
          <div className="flex items-center gap-1.5">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="rounded px-2 py-1 text-[11px] font-medium text-[#6B736D] hover:bg-[#EFE9DC]"
              >
                Cancel
              </button>
            )}
            {onSubmit && (
              <button
                type="button"
                disabled={!value.trim()}
                onClick={onSubmit}
                title={submitLabel}
                aria-label={submitLabel}
                className="inline-flex h-7 w-7 items-center justify-center rounded bg-[#2C5B46] text-white hover:bg-[#224837] disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
