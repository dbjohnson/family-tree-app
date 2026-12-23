import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  BookOpen,
  Compass,
  Crosshair,
  FileText,
  Film,
  Loader2,
  MessageCircle,
  RotateCcw,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { FamilyTreeData, MediaItem } from '../types/familyTree.ts';
import { isVideoMedia } from '../lib/dates.ts';
import { parseNoteBlocks, type InlineToken } from '../lib/noteFormat.ts';
import {
  buildChatStarterPrompts,
  buildTreeChatContext,
  type ChatHistoryTurn,
  type TreeChatUiContext,
} from '../lib/treeChatContext.ts';
import type { GeminiContent, GeminiContentPart, GeminiFunctionCall } from '../lib/geminiChat.ts';
import { describeTreeToolActivity, executeTreeChatTool } from '../lib/treeChatTools.ts';
import { describeRelationship } from '../lib/relationships.ts';
import { getRemoteAuthHeaders } from '../lib/staticSite.ts';
import type { TreeViewMode } from '../lib/treeLayout.ts';
import type { ActiveSection, DataSubTab } from '../lib/urlState.ts';
import { PersonHoverCard, usePersonHoverCard } from './PersonHoverCard.tsx';

export interface ChatDialogMessage extends ChatHistoryTurn {
  id: string;
}

export interface ChatNavAction {
  kind: 'focus' | 'history' | 'section' | 'people-filter' | 'data-tab' | 'view' | 'search';
  personId?: string;
  section?: ActiveSection;
  dataTab?: DataSubTab;
  viewMode?: TreeViewMode;
  query?: string;
  surname?: string;
}

interface TreeChatDialogProps {
  data: FamilyTreeData;
  uiContext: TreeChatUiContext;
  messages: ChatDialogMessage[];
  onChangeMessages: React.Dispatch<React.SetStateAction<ChatDialogMessage[]>>;
  onClose: () => void;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
  onOpenHistory: (personId: string) => void;
  onOpenMedia: (item: MediaItem) => void;
  onNavAction: (action: ChatNavAction) => void;
  onUnauthorized?: () => void;
}

function parseNavTarget(raw: string): ChatNavAction | null {
  const clean = raw.trim();
  if (clean.startsWith('focus:')) {
    const personId = clean.slice('focus:'.length).trim();
    return personId ? { kind: 'focus', personId } : null;
  }
  if (clean.startsWith('history:')) {
    const personId = clean.slice('history:'.length).trim();
    return personId ? { kind: 'history', personId } : null;
  }
  if (clean === 'search' || clean === 'section:search') {
    return { kind: 'search' };
  }
  if (clean.startsWith('section:')) {
    const sec = clean.slice('section:'.length).trim();
    if (sec === 'tree' || sec === 'people' || sec === 'data') {
      return { kind: 'section', section: sec };
    }
    return null;
  }
  if (clean.startsWith('data:')) {
    const tab = clean.slice('data:'.length).trim();
    if (tab === 'overview' || tab === 'media' || tab === 'sources' || tab === 'edits' || tab === 'gedcom') {
      return { kind: 'data-tab', dataTab: tab };
    }
    return null;
  }
  if (clean.startsWith('view:')) {
    const vm = clean.slice('view:'.length).trim();
    if (vm === 'horizontal' || vm === 'vertical' || vm === 'icicle' || vm === 'outline') {
      return { kind: 'view', viewMode: vm };
    }
    return null;
  }
  if (clean.startsWith('people:')) {
    const params = new URLSearchParams(clean.slice('people:'.length));
    const q = params.get('q')?.trim() || undefined;
    const surname = params.get('surname')?.trim() || undefined;
    return { kind: 'people-filter', query: q, surname };
  }
  return null;
}

function extractReferencedPeopleIds(text: string, data: FamilyTreeData): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  const re = /\]\((?:person:|nav:focus:|nav:history:)([^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const id = match[1].trim();
    if (data.people[id] && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

interface InlineRenderCtx {
  data: FamilyTreeData;
  onSelectPerson: (personId: string) => void;
  onOpenMedia: (item: MediaItem) => void;
  onNavAction: (action: ChatNavAction) => void;
  onHoverPerson: (personId: string, el: HTMLElement) => void;
  onLeavePerson: () => void;
}

function renderChatTokens(tokens: InlineToken[], ctx: InlineRenderCtx): React.ReactNode {
  return tokens.map((tok, idx) => {
    switch (tok.kind) {
      case 'link': {
        const target = tok.url.trim();
        if (target.startsWith('person:')) {
          const personId = target.slice('person:'.length).trim();
          if (ctx.data.people[personId]) {
            return (
              <button
                key={idx}
                type="button"
                onMouseEnter={(e) => ctx.onHoverPerson(personId, e.currentTarget)}
                onMouseLeave={ctx.onLeavePerson}
                onFocus={(e) => ctx.onHoverPerson(personId, e.currentTarget)}
                onBlur={ctx.onLeavePerson}
                onClick={() => ctx.onSelectPerson(personId)}
                className={`inline cursor-pointer text-left text-[#2C5B46] underline decoration-[#2C5B46]/45 underline-offset-2 transition hover:decoration-[#2C5B46] ${
                  tok.bold ? 'font-semibold' : 'font-medium'
                }`}
              >
                {tok.label}
              </button>
            );
          }
          return <span key={idx}>{tok.label}</span>;
        }

        if (target.startsWith('media:')) {
          const mediaId = target.slice('media:'.length).trim();
          const item = ctx.data.media[mediaId];
          if (item) {
            const isVid = isVideoMedia(item);
            return (
              <button
                key={idx}
                type="button"
                onClick={() => ctx.onOpenMedia(item)}
                className={`inline-flex cursor-pointer items-baseline gap-1 text-left text-[#2C5B46] underline decoration-[#2C5B46]/45 underline-offset-2 transition hover:decoration-[#2C5B46] ${
                  tok.bold ? 'font-semibold' : 'font-medium'
                }`}
              >
                {isVid ? (
                  <Film className="inline h-3 w-3 shrink-0 translate-y-[1.5px]" />
                ) : (
                  <FileText className="inline h-3 w-3 shrink-0 translate-y-[1.5px]" />
                )}
                <span>{tok.label}</span>
              </button>
            );
          }
          return <span key={idx}>{tok.label}</span>;
        }

        if (target.startsWith('nav:')) {
          const action = parseNavTarget(target.slice('nav:'.length));
          const valid =
            action &&
            ((action.kind !== 'focus' && action.kind !== 'history') ||
              (action.personId && Boolean(ctx.data.people[action.personId])));
          if (action && valid) {
            return (
              <button
                key={idx}
                type="button"
                onClick={() => ctx.onNavAction(action)}
                className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#2C5B46]/45 bg-[#2C5B46]/10 px-1.5 py-0.5 text-[11.5px] font-medium text-[#2C5B46] transition hover:bg-[#2C5B46]/20"
              >
                <Compass className="h-3 w-3 shrink-0" />
                <span>{tok.label}</span>
              </button>
            );
          }
          return <span key={idx}>{tok.label}</span>;
        }

        return (
          <a
            key={idx}
            href={target}
            target="_blank"
            rel="noreferrer"
            className={`text-[#2C5B46] underline decoration-[#2C5B46]/45 underline-offset-2 hover:decoration-[#2C5B46] ${
              tok.bold ? 'font-semibold' : 'font-medium'
            }`}
          >
            {tok.label}
          </a>
        );
      }
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-[#1E2420]">
            {tok.tokens ? renderChatTokens(tok.tokens, ctx) : tok.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic">
            {tok.tokens ? renderChatTokens(tok.tokens, ctx) : tok.text}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-[#EFE9DC] px-1 py-0.5 font-mono-code text-[11px] text-[#2E3631]"
          >
            {tok.text}
          </code>
        );
      default:
        return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
    }
  });
}

const ChatMessageBody: React.FC<{
  text: string;
  data: FamilyTreeData;
  onSelectPerson: (personId: string) => void;
  onOpenMedia: (item: MediaItem) => void;
  onNavAction: (action: ChatNavAction) => void;
  onHoverPerson: (personId: string, el: HTMLElement) => void;
  onLeavePerson: () => void;
}> = ({ text, data, onSelectPerson, onOpenMedia, onNavAction, onHoverPerson, onLeavePerson }) => {
  const blocks = useMemo(() => parseNoteBlocks(text, { allowNavLinks: true }), [text]);
  const ctx: InlineRenderCtx = {
    data,
    onSelectPerson,
    onOpenMedia,
    onNavAction,
    onHoverPerson,
    onLeavePerson,
  };

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-[#2E3631]">
      {blocks.map((block, bIdx) => {
        switch (block.kind) {
          case 'heading': {
            const cls =
              block.level === 1
                ? 'pt-1 font-display text-[15.5px] font-bold leading-snug text-[#1E2420] first:pt-0'
                : block.level === 2
                  ? 'pt-1 font-display text-[14.5px] font-bold leading-snug text-[#1E2420] first:pt-0'
                  : 'pt-1 text-[12px] font-semibold tracking-wide text-[#4A534D] uppercase first:pt-0';
            return (
              <div key={bIdx} className={cls}>
                {renderChatTokens(block.tokens, ctx)}
              </div>
            );
          }
          case 'hr':
            return <hr key={bIdx} className="my-1.5 border-[#E5DDD0]" />;
          case 'quote':
            return (
              <blockquote
                key={bIdx}
                className="border-l-2 border-[#2C5B46]/45 pl-2.5 text-[12.5px] italic text-[#4A534D]"
              >
                {block.lines.map((lineTokens, lIdx) => (
                  <p key={lIdx} className="my-0.5 first:mt-0 last:mb-0">
                    {renderChatTokens(lineTokens, ctx)}
                  </p>
                ))}
              </blockquote>
            );
          case 'ul':
            return (
              <ul key={bIdx} className="list-disc space-y-1 pl-4">
                {block.items.map((itemTokens, iIdx) => (
                  <li key={iIdx}>{renderChatTokens(itemTokens, ctx)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={bIdx} className="list-decimal space-y-1 pl-4">
                {block.items.map((itemTokens, iIdx) => (
                  <li key={iIdx}>{renderChatTokens(itemTokens, ctx)}</li>
                ))}
              </ol>
            );
          case 'table':
            return (
              <div key={bIdx} className="overflow-x-auto rounded-lg border border-[#E5DDD0]">
                <table className="w-full border-collapse text-left text-[11.5px]">
                  <thead>
                    <tr className="border-b border-[#E5DDD0] bg-[#F3EEE4]">
                      {block.headers.map((hTokens, hIdx) => (
                        <th key={hIdx} className="px-2 py-1 font-semibold text-[#1E2420]">
                          {renderChatTokens(hTokens, ctx)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE5D8]">
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cellTokens, cIdx) => (
                          <td key={cIdx} className="px-2 py-1 align-top">
                            {renderChatTokens(cellTokens, ctx)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'paragraph':
            return (
              <p key={bIdx} className="my-0">
                {block.lines.map((lineTokens, lIdx) => (
                  <React.Fragment key={lIdx}>
                    {lIdx > 0 && ' '}
                    {renderChatTokens(lineTokens, ctx)}
                  </React.Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
};

export const TreeChatDialog: React.FC<TreeChatDialogProps> = ({
  data,
  uiContext,
  messages,
  onChangeMessages,
  onClose,
  onSelectPerson,
  onFocusPerson,
  onOpenHistory,
  onOpenMedia,
  onNavAction,
  onUnauthorized,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [statusLabel, setStatusLabel] = useState('Searching the tree...');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const {
    hoverTarget,
    showHoverCard,
    scheduleHideHoverCard,
    cancelHideHoverCard,
    hideHoverCardNow,
  } = usePersonHoverCard(140);

  const handleHoverPerson = (personId: string, el: HTMLElement) => {
    const relation = data.meta.rootPersonId
      ? describeRelationship(data, data.meta.rootPersonId, personId) || undefined
      : undefined;
    showHoverCard(personId, el, relation);
  };

  const handleSelectPersonFromChat = (personId: string) => {
    hideHoverCardNow();
    onSelectPerson(personId);
  };

  const handleFocusPersonFromChat = (personId: string) => {
    hideHoverCardNow();
    onFocusPerson(personId);
  };

  const handleOpenHistoryFromChat = (personId: string) => {
    hideHoverCardNow();
    onOpenHistory(personId);
  };

  const starterPrompts = useMemo(
    () => buildChatStarterPrompts(data, uiContext.focusPersonId),
    [data, uiContext.focusPersonId],
  );

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending, error]);

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;

    const userMsg: ChatDialogMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text,
    };
    const nextHistory = [...messages, userMsg];
    onChangeMessages(nextHistory);
    setInput('');
    setError(null);
    setStatusLabel('Searching the tree...');
    setSending(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const recentTurns: ChatHistoryTurn[] = nextHistory.slice(-10).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const context = buildTreeChatContext(data, uiContext, recentTurns);
      let contents: GeminiContent[] = recentTurns.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.text }],
      }));

      const MAX_TOOL_ROUNDS = 4;
      let finalReply: string | null = null;

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
        const allowToolsThisRound = round < MAX_TOOL_ROUNDS;
        const res = await fetch('./api/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getRemoteAuthHeaders(),
          },
          credentials: 'same-origin',
          signal: controller.signal,
          body: JSON.stringify({
            contents,
            context,
            enableTools: allowToolsThisRound,
          }),
        });

        if (res.status === 401) {
          onUnauthorized?.();
          setError('Please sign in again to continue chatting.');
          return;
        }

        const payload = (await res.json().catch(() => ({}))) as {
          done?: boolean;
          reply?: string;
          modelContent?: GeminiContent;
          functionCalls?: GeminiFunctionCall[];
          error?: string;
        };

        if (!res.ok) {
          setError(payload.error || `Unable to reach the assistant (HTTP ${res.status}).`);
          return;
        }

        if (
          payload.done === false &&
          payload.modelContent &&
          Array.isArray(payload.functionCalls) &&
          payload.functionCalls.length > 0 &&
          allowToolsThisRound
        ) {
          setStatusLabel(describeTreeToolActivity(payload.functionCalls[0].name));
          const responseParts: GeminiContentPart[] = payload.functionCalls.map((call) => ({
            functionResponse: {
              ...(call.id ? { id: call.id } : {}),
              name: call.name,
              response: executeTreeChatTool(data, call.name, call.args || {}),
            },
          }));
          contents = [
            ...contents,
            payload.modelContent,
            { role: 'user', parts: responseParts },
          ];
          continue;
        }

        if (payload.reply) {
          finalReply = payload.reply;
          break;
        }

        setError(payload.error || 'The assistant did not return an answer.');
        return;
      }

      if (!finalReply) {
        setError('Unable to complete the query. Please try rephrasing your question.');
        return;
      }

      onChangeMessages((cur) => [
        ...cur,
        {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: finalReply!,
        },
      ]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setSending(false);
    setError(null);
    onChangeMessages([]);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  return (
    <>
    <aside
      role="dialog"
      aria-label="Tree navigation assistant"
      className="fixed right-3 bottom-14 z-30 flex h-[min(540px,calc(100vh-7.5rem))] w-[min(400px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl sm:right-4"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E8E1D5] bg-[#FAF6EE] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2C5B46] text-white">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-bold leading-tight text-[#1E2420]">
              Tree Guide
            </h2>
            <p className="truncate text-[10.5px] leading-tight text-[#6B736D]">
              Session only · history is not saved
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              title="Start a new chat"
              className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[#5A635D] transition hover:bg-[#EFE9DC] hover:text-[#1E2420]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close Tree Guide"
            aria-label="Close Tree Guide"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#5A635D] transition hover:bg-[#EFE9DC] hover:text-[#1E2420]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        onScroll={hideHoverCardNow}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3"
      >
        {messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className="rounded-xl border border-[#EAE3D5] bg-[#FAF6EE]/80 p-3 text-xs leading-relaxed text-[#4A534D]">
              <div className="flex items-center gap-1.5 font-semibold text-[#1E2420]">
                <MessageCircle className="h-3.5 w-3.5 text-[#2C5B46]" />
                <span>Ask about anyone in {data.meta.title}</span>
              </div>
              <p className="mt-1">
                Find relatives, check how people are related, explore stories and photos, or jump straight to a branch on the chart.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="px-0.5 text-[10px] font-semibold tracking-wider text-[#7B837D] uppercase">
                Try asking
              </div>
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendMessage(prompt)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#E6DFD2] bg-white px-3 py-2 text-left text-xs text-[#2E3631] transition hover:border-[#2C5B46]/55 hover:bg-[#FAF6EE]"
                >
                  <span>{prompt}</span>
                  <ArrowUp className="h-3.5 w-3.5 shrink-0 rotate-45 text-[#2C5B46] opacity-70" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#2C5B46] px-3 py-2 text-[13px] leading-relaxed text-white shadow-2xs">
                    {msg.text}
                  </div>
                </div>
              );
            }

            const linkedPersonIds = extractReferencedPeopleIds(msg.text, data);
            return (
              <div key={msg.id} className="flex flex-col items-start gap-1.5">
                <div className="max-w-[95%] rounded-2xl rounded-bl-sm border border-[#E8E1D5] bg-[#FAF6EE] px-3 py-2.5 shadow-2xs">
                  <ChatMessageBody
                    text={msg.text}
                    data={data}
                    onSelectPerson={handleSelectPersonFromChat}
                    onOpenMedia={onOpenMedia}
                    onNavAction={onNavAction}
                    onHoverPerson={handleHoverPerson}
                    onLeavePerson={scheduleHideHoverCard}
                  />
                </div>
                {linkedPersonIds.length > 0 && (
                  <div className="flex flex-wrap gap-1 pl-0.5">
                    {linkedPersonIds.map((pid) => {
                      const p = data.people[pid];
                      if (!p) return null;
                      return (
                        <div
                          key={pid}
                          onMouseEnter={(e) => handleHoverPerson(pid, e.currentTarget)}
                          onMouseLeave={scheduleHideHoverCard}
                          className="inline-flex items-center overflow-hidden rounded-lg border border-[#DDD5C7] bg-white text-[11px] shadow-2xs"
                        >
                          <button
                            type="button"
                            onClick={() => handleFocusPersonFromChat(pid)}
                            aria-label={`Focus ${p.fullName} in tree`}
                            className="flex items-center gap-1 px-2 py-1 font-medium text-[#2C5B46] transition hover:bg-[#F5F0E6]"
                          >
                            <Crosshair className="h-3 w-3 shrink-0" />
                            <span className="max-w-[140px] truncate">{p.fullName}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSelectPersonFromChat(pid)}
                            title={`Open ${p.fullName}'s profile`}
                            aria-label={`Open ${p.fullName}'s profile`}
                            className="border-l border-[#E8E1D5] px-1.5 py-1 text-[#5A635D] transition hover:bg-[#F5F0E6] hover:text-[#1E2420]"
                          >
                            <User className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenHistoryFromChat(pid)}
                            title={`Read ${p.fullName}'s ancestor history`}
                            aria-label={`Read ${p.fullName}'s ancestor history`}
                            className="border-l border-[#E8E1D5] px-1.5 py-1 text-[#5A635D] transition hover:bg-[#F5F0E6] hover:text-[#1E2420]"
                          >
                            <BookOpen className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-center gap-2 rounded-xl border border-[#E8E1D5] bg-[#FAF6EE] px-3 py-2 text-xs text-[#5A635D]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2C5B46]" />
            <span>{statusLabel}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-300/70 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            {error}
          </div>
        )}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="shrink-0 border-t border-[#E8E1D5] bg-[#FAF6EE]/90 p-2.5"
      >
        <div className="flex items-end gap-2 rounded-xl border border-[#D8D0C2] bg-white px-2.5 py-1.5 focus-within:border-[#2C5B46]">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={sending}
            placeholder="Ask to find a relative or navigate..."
            className="max-h-24 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-[13px] leading-snug text-[#1E2420] placeholder-[#8A918B] outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2C5B46] text-white transition hover:bg-[#224837] disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </form>
    </aside>
    {typeof document !== 'undefined' &&
      hoverTarget &&
      createPortal(
        <PersonHoverCard
          data={data}
          target={hoverTarget}
          focusPersonId={uiContext.focusPersonId}
          onMouseEnter={cancelHideHoverCard}
          onMouseLeave={scheduleHideHoverCard}
          onOpenProfile={handleSelectPersonFromChat}
          onFocusPerson={handleFocusPersonFromChat}
        />,
        document.body,
      )}
    </>
  );
};
